import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, Field, FormError } from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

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
    case 'invalid_request':
      return 'Check the details and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

export function LoginPage() {
  const { api, signIn } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [needsName, setNeedsName] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
        setError('Almost there — what should we call you?');
      } else {
        setError(message(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Campus Sale</h1>
        <p className="mt-1.5 text-sm text-slate-600">Buy and sell within your campus.</p>
      </div>

      <Card>
        {step === 'email' ? (
          <form onSubmit={sendCode} className="space-y-4" noValidate>
            <h2 className="text-lg font-semibold text-slate-900">Sign in</h2>
            <Field
              label="College email"
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              required
              placeholder="you@college.edu"
              hint="We email you a 6-digit code. No password needed."
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <FormError>{error}</FormError>
            <Button type="submit" disabled={busy || email.trim() === ''} className="w-full">
              {busy ? 'Sending…' : 'Email me a code'}
            </Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-4" noValidate>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Enter your code</h2>
              <p className="mt-1 text-sm text-slate-600">
                Sent to <span className="font-medium text-slate-900">{email}</span>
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
              className="tracking-[0.4em]"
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
              disabled={busy || code.length !== 6 || (needsName && name.trim() === '')}
              className="w-full"
            >
              {busy ? 'Checking…' : 'Sign in'}
            </Button>
            <div className="flex justify-between text-sm">
              <Button
                type="button"
                variant="ghost"
                className="px-2"
                onClick={() => {
                  setStep('email');
                  setCode('');
                  setNeedsName(false);
                  setError('');
                }}
              >
                Use another email
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="px-2"
                disabled={busy}
                onClick={sendCode}
              >
                Resend code
              </Button>
            </div>
          </form>
        )}
      </Card>
    </main>
  );
}
