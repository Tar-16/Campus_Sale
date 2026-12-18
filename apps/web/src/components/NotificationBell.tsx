import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';
import type { AppNotification } from '../lib/trust';
import { useDismiss } from '../lib/useDismiss';
import { headerControlClass } from './headerControl';
import { BellIcon } from './icons';
import { LinkButton } from './ui';

/**
 * The bell: unread count on the icon, the latest notifications in a panel.
 *
 * Both come from REST, so whatever happened while the user was offline shows
 * up on load; the socket only tells the app to refetch (see realtime.tsx).
 */
export function NotificationBell() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapper = useRef<HTMLDivElement>(null);

  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api.unreadNotificationCount(),
    // A safety net for a socket that is down: never more than a minute stale.
    refetchInterval: 60_000,
    meta: { quiet: true },
  });
  const list = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => api.notifications(),
    enabled: open,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const readAll = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSettled: refresh,
  });
  const readOne = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSettled: refresh,
  });

  useDismiss(wrapper, open, setOpen);

  const count = unread.data?.count ?? 0;
  const go = (n: AppNotification) => {
    if (!n.read) readOne.mutate(n.id);
    setOpen(false);
    void navigate(n.link);
  };

  return (
    <div className="sm:relative" ref={wrapper}>
      <button
        type="button"
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={`${headerControlClass} w-11`}
      >
        <BellIcon />
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-2 -right-2 max-sm:-right-0.5 grid h-5.5 min-w-5.5 place-items-center bg-red px-1 text-xs font-semibold text-white"
          >
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications"
          className="absolute inset-x-4 top-17 z-20 border-2 border-ink bg-card text-ink shadow-card sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-88"
        >
          <div className="flex items-center justify-between gap-3 border-b-2 border-ink px-4 py-2.5">
            <h2 className="condensed text-xl font-extrabold">Notifications</h2>
            <LinkButton
              disabled={count === 0 || readAll.isPending}
              onClick={() => readAll.mutate()}
            >
              Mark all read
            </LinkButton>
          </div>
          {list.isPending ? (
            <p role="status" className="px-4 py-6 text-center text-sm text-muted">
              Loading…
            </p>
          ) : list.isError ? (
            <p className="px-4 py-6 text-center text-sm text-red">Could not load notifications.</p>
          ) : list.data.items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">
              Nothing yet. Order updates and messages appear here.
            </p>
          ) : (
            <ul className="max-h-96 divide-y-2 divide-dashed divide-rule overflow-y-auto">
              {list.data.items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => go(n)}
                    className={`block w-full cursor-pointer px-4 py-3 text-left text-sm hover:bg-paper focus-visible:-outline-offset-3 ${
                      n.read ? 'text-muted' : 'bg-note font-medium'
                    }`}
                  >
                    <span className="block">{n.body}</span>
                    <span className="mt-0.5 block text-xs font-normal text-muted">
                      {n.read ? '' : 'New · '}
                      {formatAge(n.createdAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
