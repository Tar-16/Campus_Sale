import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '../lib/auth';
import { showErrorToast } from '../lib/toast';
import { useDismiss } from '../lib/useDismiss';
import { NotificationBell } from './NotificationBell';
import { headerControlClass } from './headerControl';
import { MenuIcon } from './icons';
import { Button, ButtonLink } from './ui';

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

/**
 * Conversations with something unread. The API keeps at most one unread
 * notification per conversation, so this counts them in the bell's list. That
 * is the newest page only: one buried under twenty later ones is not counted.
 */
function useUnreadConversations(): number {
  const { api } = useAuth();
  const list = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => api.notifications(),
    // Like the bell's count: a safety net for a socket that is down.
    refetchInterval: 60_000,
    meta: { quiet: true },
  });
  return list.data?.items.filter((n) => n.type === 'NEW_MESSAGE' && !n.read).length ?? 0;
}

function Tab({
  to,
  end,
  label,
  unread = 0,
  onNavigate,
}: (typeof NAV)[number] & { unread?: number; onNavigate: () => void }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `border-b-3 px-3.5 py-3 text-[15px] whitespace-nowrap hover:text-white focus-visible:-outline-offset-3 ${
          isActive ? 'border-red-on-ink font-semibold text-white' : 'border-transparent text-tab'
        }`
      }
    >
      {label}
      {unread > 0 ? (
        <>
          {' '}
          <span className="ml-1 bg-red px-1.5 py-px text-xs font-normal text-white">
            {unread} <span className="sr-only">unread</span>
          </span>
        </>
      ) : null}
    </NavLink>
  );
}

export function Logo() {
  return (
    <span className="condensed text-2xl leading-none font-extrabold tracking-[0.02em] text-paper sm:text-[32px]">
      Campus<span className="text-red-on-ink">Sale</span>
    </span>
  );
}

const initials = (name: string) => {
  const words = name.trim().split(/\s+/);
  return [words[0], words.length > 1 ? words.at(-1) : '']
    .map((w) => w?.charAt(0).toUpperCase() ?? '')
    .join('');
};

/** Who is signed in, and the way out. */
function AccountMenu() {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useDismiss(wrapper, open, setOpen);
  if (!user) return null;

  return (
    <div className="relative" ref={wrapper}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={() => setOpen((v) => !v)}
        className={`${headerControlClass} gap-2 px-1 sm:pr-2.5`}
      >
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-full bg-avatar text-[13px] font-semibold text-ink"
        >
          {initials(user.name)}
        </span>
        <span className="max-w-32 truncate text-sm max-sm:sr-only">
          {user.name.split(' ')[0]} <span className="sr-only">account menu</span>
        </span>
        <span aria-hidden="true" className="text-sm max-sm:hidden">
          ▾
        </span>
      </button>
      <div
        id="account-menu"
        hidden={!open}
        className="absolute top-full right-0 z-20 mt-2 w-60 border-2 border-ink bg-card p-4 text-ink shadow-card"
      >
        <p className="truncate font-semibold">{user.name}</p>
        <p className="truncate text-sm text-muted">{user.email}</p>
        <Button
          variant="secondary"
          className="mt-3 w-full"
          onClick={() =>
            void signOut().catch(() => showErrorToast('Could not sign out. Try again.'))
          }
        >
          Sign out
        </Button>
      </div>
    </div>
  );
}

/**
 * App chrome for signed-in pages: an ink header over a row of tabs. On a phone
 * the tabs fold into the menu button.
 */
export function Layout() {
  const { user } = useAuth();
  const unread = useUnreadConversations();
  const [menuOpen, setMenuOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const closeMenu = () => setMenuOpen(false);
  useDismiss(header, menuOpen, setMenuOpen);

  return (
    <div className="min-h-dvh">
      <header ref={header} className="on-ink sticky top-0 z-30 bg-ink text-paper">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center gap-1.5 px-4 py-3.5 sm:gap-4 sm:px-6">
          <button
            type="button"
            aria-label="Menu"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen((v) => !v)}
            className={`${headerControlClass} w-11 md:hidden`}
          >
            <MenuIcon />
          </button>
          <div className="flex grow">
            <Link to="/">
              <Logo />
            </Link>
          </div>
          <NotificationBell />
          <ButtonLink to="/listings/new" variant="accent" className="max-sm:px-2.5">
            <span>
              <span aria-hidden="true">+ </span>Pin
              <span className="max-sm:sr-only"> a listing</span>
            </span>
          </ButtonLink>
          <AccountMenu />
        </div>

        <nav
          id="main-nav"
          aria-label="Main"
          className={`border-t border-ink-line bg-tabbar ${menuOpen ? '' : 'max-md:hidden'}`}
        >
          <div className="mx-auto flex max-w-[1180px] flex-col gap-x-1 px-4 max-md:py-2 sm:px-6 md:flex-row md:flex-wrap md:items-center">
            {NAV.map((item) => (
              <Tab
                key={item.to}
                {...item}
                unread={item.to === '/messages' ? unread : 0}
                onNavigate={closeMenu}
              />
            ))}
            {user?.role === 'ADMIN' ? (
              <>
                <span
                  aria-hidden="true"
                  className="bg-ink-line max-md:my-2 max-md:h-0.5 md:mx-2.5 md:h-5.5 md:w-0.5"
                />
                <span className="condensed text-[13px] tracking-[0.14em] text-avatar max-md:px-3.5 max-md:pt-1">
                  Admin
                </span>
                {ADMIN_NAV.map((item) => (
                  <Tab key={item.to} {...item} onNavigate={closeMenu} />
                ))}
              </>
            ) : null}
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-[1180px] px-4 pt-8 pb-18 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
