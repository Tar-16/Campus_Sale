import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '../lib/auth';
import { showErrorToast } from '../lib/toast';
import { NotificationBell } from './NotificationBell';
import { Button } from './ui';

const NAV = [
  { to: '/', label: 'Browse', end: true },
  { to: '/my-listings', label: 'My listings', end: false },
  { to: '/orders', label: 'Orders', end: false },
  { to: '/messages', label: 'Messages', end: false },
  { to: '/earnings', label: 'Earnings', end: false },
  { to: '/wishlist', label: 'Saved', end: false },
];
const ADMIN_NAV = [
  { to: '/admin/disputes', label: 'Disputes', end: false },
  { to: '/admin/moderation', label: 'Moderation', end: false },
];

function NavLinks() {
  const { user } = useAuth();
  const items = user?.role === 'ADMIN' ? [...NAV, ...ADMIN_NAV] : NAV;
  return (
    <>
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            `rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
              isActive
                ? 'bg-brand-50 text-brand-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          {item.label}
        </NavLink>
      ))}
    </>
  );
}

export function Logo() {
  return (
    <span className="text-base font-bold tracking-tight text-slate-900">
      Campus<span className="text-brand-600">Sale</span>
    </span>
  );
}

/**
 * App chrome for signed-in pages.
 *
 * Below the lg breakpoint the navigation drops to its own scrolling row under
 * the logo: an admin's eight links do not fit beside it on a tablet, let alone
 * at 375px. The links are rendered twice rather than reflowed with order
 * utilities, because two plain rows are easier to read than one row pretending
 * to be two.
 */
export function Layout() {
  const { signOut } = useAuth();
  const { pathname } = useLocation();
  const scroller = useRef<HTMLElement>(null);

  // Bring the current page's link into view when it sits past the edge.
  useEffect(() => {
    scroller.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [pathname]);

  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <Link
            to="/"
            className="rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          >
            <Logo />
          </Link>

          <nav aria-label="Main" className="hidden items-center gap-0.5 lg:flex">
            <NavLinks />
          </nav>

          <div className="flex items-center gap-1">
            <NotificationBell />
            <Button
              variant="ghost"
              className="px-3"
              onClick={() =>
                void signOut().catch(() => showErrorToast('Could not sign out. Try again.'))
              }
            >
              Sign out
            </Button>
          </div>
        </div>

        <nav
          ref={scroller}
          aria-label="Main"
          className="flex items-center gap-0.5 overflow-x-auto border-t border-slate-100 px-2 py-1 [scrollbar-width:none] sm:justify-center lg:hidden"
        >
          <NavLinks />
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
