import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { OtpService } from './auth/otpService.js';
import { authRouter } from './auth/routes.js';
import { SessionService } from './auth/sessionService.js';
import { chatRouter } from './chat/routes.js';
import type { ChatService } from './chat/service.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import type { EmailSender } from './email/sender.js';
import { HttpError } from './lib/httpError.js';
import { type RateLimitStore, rateLimit } from './lib/rateLimit.js';
import { listingsRouter, uploadErrorToHttpError } from './listings/routes.js';
import { moderationRouter } from './moderation/routes.js';
import { ModerationService } from './moderation/service.js';
import { notificationsRouter } from './notifications/routes.js';
import { reviewsRouter } from './reviews/routes.js';
import { escrowRouter } from './escrow/routes.js';
import { ordersRouter } from './orders/routes.js';
import type { OrderScheduler } from './orders/timeouts.js';
import type { MockGateway } from './payments/mock/gateway.js';
import { mockGatewayRouter, paymentsRouter, webhooksRouter } from './payments/routes.js';
import type { PaymentService } from './payments/service.js';
import type { StorageProvider } from './storage/provider.js';

export interface AppDeps {
  config: Config;
  db: Db;
  emailSender: EmailSender;
  rateLimitStore: RateLimitStore;
  storage: StorageProvider;
  /** Schedules order timeouts (BullMQ in production). */
  orderScheduler: OrderScheduler;
  /** Payment attempts, results and refunds, over the configured PaymentProvider. */
  payments: PaymentService;
  /** Chat rules, shared with the Socket.IO server (chat/socket.ts). */
  chat: ChatService;
  /** The mock provider's simulated hosted checkout; only with PAYMENT_PROVIDER=mock. */
  mockGateway?: MockGateway;
  /**
   * Serves stored images straight off the filesystem, for the local-disk
   * provider only. A cloud provider serves its own URLs and passes nothing here,
   * which is why this is wiring and not a property of the app.
   */
  serveUploadsFrom?: { urlPrefix: string; directory: string };
}

export function createApp({
  config,
  db,
  emailSender,
  rateLimitStore,
  storage,
  orderScheduler,
  payments,
  chat,
  mockGateway,
  serveUploadsFrom,
}: AppDeps) {
  const app = express();
  app.disable('x-powered-by');

  // Only the web app's origin may call the API with cookies.
  app.use(cors({ origin: config.webOrigin, credentials: true }));
  // Before express.json(): webhook signatures are checked on the raw bytes.
  app.use(webhooksRouter(payments));
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  const otp = new OtpService(db, config, emailSender);
  const sessions = new SessionService(db, config);
  app.use(
    '/auth',
    rateLimit({
      store: rateLimitStore,
      windowSeconds: config.rateLimit.windowSeconds,
      max: config.rateLimit.maxRequests,
      name: 'auth',
    }),
    authRouter({ config, db, otp, sessions }),
  );

  if (serveUploadsFrom) {
    app.use(
      serveUploadsFrom.urlPrefix,
      express.static(serveUploadsFrom.directory, {
        // Stored objects are immutable: a new upload gets a new random key, so a
        // cached image can never be stale.
        immutable: true,
        maxAge: '365d',
        index: false,
        // Nothing here should be executed or interpreted by the browser; the
        // uploads are images and are served as the type stored with them.
        setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
      }),
    );
  }

  // Before the listings router: that one applies requireAuth to everything that
  // reaches it, and orders do their own auth.
  app.use(escrowRouter({ config, db, storage, payments }));
  app.use(paymentsRouter({ config, db, storage, payments }));
  if (mockGateway) app.use(mockGatewayRouter({ config, db, gateway: mockGateway }));
  app.use(reviewsRouter({ config, db, storage }));
  app.use(ordersRouter({ config, db, storage, scheduler: orderScheduler, payments }));
  app.use(chatRouter({ config, db, chat }));
  app.use(notificationsRouter({ config, db }));
  app.use(moderationRouter({ config, db, moderation: new ModerationService(db, sessions) }));
  app.use(listingsRouter({ config, db, storage }));

  // Express identifies error handlers by their 4-argument signature.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    // AuthError is an HttpError, so one branch covers every expected failure.
    const expected = err instanceof HttpError ? err : uploadErrorToHttpError(err);
    if (expected) {
      res.status(expected.status).json({ error: expected.code, ...expected.extra });
    } else if (err instanceof ZodError) {
      res.status(400).json({ error: 'invalid_request', issues: err.issues.map((i) => i.message) });
    } else if ((err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_request' });
    } else {
      console.error(err);
      res.status(500).json({ error: 'internal_error' });
    }
  };
  app.use(onError);

  return app;
}
