import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { type Socket, io } from 'socket.io-client';
import { useAuth } from './auth';
import { SOCKET_URL } from './config';
import type { AppNotification } from './trust';

/**
 * The chat socket, shared by the whole signed-in app.
 *
 * Authentication follows the REST client: the handshake carries the in-memory
 * access token, read fresh on every (re)connect. When the server says the
 * token expired (a connect_error `token_expired`, or `auth_expired` on a live
 * socket), we refresh through the ApiClient, which rotates the cookie
 * single-flight, and reconnect. A ban (`account_banned`) ends the session.
 *
 * The socket only speeds things up: notifications and messages are also loaded
 * over REST, so a dropped connection never loses anything.
 */

export interface Realtime {
  socket: Socket | null;
  connected: boolean;
}

const RealtimeContext = createContext<Realtime>({ socket: null, connected: false });

export function RealtimeProvider({
  children,
  createSocket = defaultSocket,
}: {
  children: ReactNode;
  createSocket?: (getToken: () => string | null) => Socket;
}) {
  const { api, status } = useAuth();
  const queryClient = useQueryClient();
  const [state, setState] = useState<Realtime>({ socket: null, connected: false });

  useEffect(() => {
    if (status !== 'signedIn') return;
    const socket = createSocket(() => api.getAccessToken());
    let stopped = false;

    const reauthenticate = async () => {
      const token = await api.refresh();
      // A failed refresh has already signed the user out; nothing to reconnect.
      if (token && !stopped) socket.connect();
    };

    socket.on('connect', () => setState({ socket, connected: true }));
    socket.on('disconnect', () => setState({ socket, connected: false }));
    socket.on('connect_error', (err: Error) => {
      if (err.message === 'token_expired') {
        void reauthenticate();
      } else if (err.message === 'account_banned') {
        api.endBannedSession();
      }
      // Anything else (network) is retried by socket.io itself.
    });
    socket.on('auth_expired', () => void reauthenticate());
    socket.on('account_banned', () => api.endBannedSession());
    socket.on('notification:new', (n: AppNotification) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (n.type !== 'NEW_MESSAGE') {
        // Order pages and lists show the new status without a reload.
        void queryClient.invalidateQueries({ queryKey: ['order'] });
        void queryClient.invalidateQueries({ queryKey: ['orders'] });
      }
    });
    // An open ChatPanel adds the message to its own thread; here only the inbox
    // needs to re-sort.
    socket.on('message:new', () => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    });

    // Consumers see the socket once it connects; until then they use REST.
    socket.connect();
    return () => {
      stopped = true;
      socket.removeAllListeners();
      socket.disconnect();
      setState({ socket: null, connected: false });
    };
  }, [api, status, queryClient, createSocket]);

  return <RealtimeContext value={state}>{children}</RealtimeContext>;
}

function defaultSocket(getToken: () => string | null): Socket {
  return io(SOCKET_URL, {
    autoConnect: false,
    // Called on every connection attempt, so a reconnect sends the new token.
    auth: (cb) => cb({ token: getToken() }),
    // No long-polling: pages load the same data over REST when the socket is down.
    transports: ['websocket'],
  });
}

export function useRealtime(): Realtime {
  return useContext(RealtimeContext);
}
