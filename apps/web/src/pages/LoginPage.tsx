import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Pinned } from '../components/Pinned';
import { Button, Field, FormError, LinkButton, useDocumentTitle } from '../components/ui';
import { ApiError, type DemoRole } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useDemoMode } from '../lib/useDemoMode';

/** Human wording for the API's error codes. */
function message(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Something went wrong. Please try again.';
  switch (err.code) {
    case 'email_domain_not_allowed':
      return 'Use your college email address.';
    case 'resend_cooldown':
      return `Hold on ${err.retryAfterSeconds ?? 60}s before asking for another code.`;
    case 'otp_invalid':
      return 'That code is not right. Check it and try again.';
    case 'otp_expired':
      return 'That code has expired. Ask for a new one.';
    case 'too_many_attempts':
      return 'Too many tries. Ask for a new code.';
    case 'rate_limited':
      return 'Too many requests. Try again in a minute.';
    case 'email_send_failed':
      return 'We could not send the email. Try again shortly.';
    case 'demo_mode':
      return 'This is a demo, so no emails are sent. Use one of the demo accounts.';
    case 'demo_not_ready':
      return 'The demo data is being reset. Try again in a minute.';
    case 'invalid_request':
      return 'Check the details and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

const DEMO_ACCOUNTS: { role: DemoRole; label: string; about: string }[] = [
  { role: 'buyer', label: 'Try as buyer', about: 'Order something and pay with test money.' },
  { role: 'seller', label: 'Try as seller', about: 'See listings, sales and earnings.' },
  { role: 'admin', label: 'Try as admin', about: 'Settle disputes and review reports.' },
];

/** A public demo: pick an account, no code needed. */
function DemoAccounts() {
  const { api, signIn } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function enter(role: DemoRole) {
    setBusy(true);
    setError('');
    try {
      signIn(await api.demoLogin(role));
      void navigate('/', { replace: true });
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <section className="mb-8 border-b-2 border-dashed border-edge pb-8">
      <h1 className="condensed text-4xl leading-none font-extrabold">Try the demo</h1>
      <p className="mt-2 text-[15px] text-muted">
        Pick an account to look around. Everyone shares these three, so others may see what you do.
      </p>
      <ul className="mt-5 space-y-4">
        {DEMO_ACCOUNTS.map(({ role, label, about }) => (
          <li key={role}>
            <Button
              variant="accent"
              className="w-full"
              disabled={busy}
              aria-describedby={`demo-${role}`}
              onClick={() => void enter(role)}
            >
              {label}
            </Button>
            <p id={`demo-${role}`} className="mt-1 text-sm text-muted">
              {about}
            </p>
          </li>
        ))}
      </ul>
      {error ? (
        <div className="mt-5">
          <FormError>{error}</FormError>
        </div>
      ) : null}
    </section>
  );
}

export function LoginPage() {
  const { api, signIn } = useAuth();
  const navigate = useNavigate();
  const demo = useDemoMode();

  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [needsName, setNeedsName] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useDocumentTitle('Sign in');

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.requestOtp(email);
      setStep('code');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const session = await api.verifyOtp({
        email,
        code,
        ...(needsName && name.trim() ? { name: name.trim() } : {}),
      });
      signIn(session);
      void navigate('/', { replace: true });
    } catch (err) {
      // First login: the API has accepted the code but needs a display name.
      if (err instanceof ApiError && err.code === 'name_required') {
        setNeedsName(true);
        setError('Almost there. What should we call you?');
      } else {
        setError(message(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md py-6 sm:py-16">
      <Pinned index={2} className="px-5 py-8 sm:px-8">
        {demo ? <DemoAccounts /> : null}
        {step === 'email' ? (
          <form onSubmit={sendCode} className="space-y-5" noValidate>
            {demo ? (
              <div>
                <h2 className="condensed text-2xl leading-none font-extrabold">
                  Sign in with email
                </h2>
                <p className="mt-2 text-[15px] text-muted">
                  Off in this demo: no emails are sent. In the real app, students sign in here with
                  a 6-digit code sent to their college email.
                </p>
              </div>
            ) : (
              <h1 className="condensed text-4xl leading-none font-extrabold">Sign in</h1>
            )}
            <Field
              label="College email"
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              required
              placeholder="you@college.edu"
              hint={demo ? undefined : 'We email you a 6-digit code. No password needed.'}
              disabled={demo}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <FormError>{error}</FormError>
            <Button
              type="submit"
              variant="accent"
              disabled={demo || busy || email.trim() === ''}
              className="w-full"
            >
              {busy ? 'Sending…' : 'Email me a code'}
            </Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-5" noValidate>
            <div>
              <h1 className="condensed text-4xl leading-none font-extrabold">Enter your code</h1>
              <p className="mt-2 text-[15px] text-muted">
                Sent to <span className="font-semibold text-ink">{email}</span>
              </p>
            </div>
            <Field
              label="6-digit code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="font-display text-2xl font-bold tracking-[0.3em]"
            />
            {needsName ? (
              <Field
                label="Your name"
                name="name"
                autoComplete="name"
                required
                autoFocus
                placeholder="Asha Rao"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            ) : null}
            <FormError>{error}</FormError>
            <Button
              type="submit"
              variant="accent"
              disabled={busy || code.length !== 6 || (needsName && name.trim() === '')}
              className="w-full"
            >
              {busy ? 'Checking…' : 'Sign in'}
            </Button>
            <div className="flex flex-wrap justify-between gap-3">
              <LinkButton
                onClick={() => {
                  setStep('email');
                  setCode('');
                  setNeedsName(false);
                  setError('');
                }}
              >
                Use another email
              </LinkButton>
              <LinkButton disabled={busy} onClick={sendCode}>
                Resend code
              </LinkButton>
            </div>
          </form>
        )}
      </Pinned>
    </div>
  );
}
