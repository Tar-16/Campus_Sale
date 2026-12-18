import { Link, Outlet, useLocation } from 'react-router';
import { Logo } from './Layout';
import { ButtonLink } from './ui';

/** App chrome for visitors who are not signed in: landing, sign-in and 404. */
export function PublicLayout() {
  const onLogin = useLocation().pathname === '/login';
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="on-ink bg-ink text-paper">
        <div className="mx-auto flex min-h-18 max-w-[1180px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/">
            <Logo />
          </Link>
          {onLogin ? null : (
            <ButtonLink to="/login" variant="accent">
              Sign in
            </ButtonLink>
          )}
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1180px] flex-1 px-4 pt-8 pb-18 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
