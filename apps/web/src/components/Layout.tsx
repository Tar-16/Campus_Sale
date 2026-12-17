import { Link, Outlet } from 'react-router';
import { useAuth } from '../lib/auth';
import { Button } from './ui';

/** App chrome for signed-in pages: a compact header that works on a phone. */
export function Layout() {
  const { user, signOut } = useAuth();
  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <Link to="/" className="text-base font-bold tracking-tight text-slate-900">
            Campus<span className="text-brand-600">Sale</span>
          </Link>
          <div className="flex items-center gap-1.5">
            <span className="hidden max-w-[16rem] truncate text-sm text-slate-600 sm:block">
              {user?.email}
            </span>
            <Button variant="ghost" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
