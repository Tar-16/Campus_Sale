import { Link, Outlet, useLocation } from 'react-router';
import { Logo } from './Layout';
import { ButtonLink } from './ui';

/** App chrome for visitors who are not signed in: landing, sign-in and 404. */
export function PublicLayout() {
  const onLogin = useLocation().pathname === '/login';
  return (
    <div className="flex min-h-dvh flex-col bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <Link
            to="/"
            className="rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          >
            <Logo />
          </Link>
          {onLogin ? null : (
            <ButtonLink to="/login" variant="secondary" size="sm">
              Sign in
            </ButtonLink>
          )}
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
