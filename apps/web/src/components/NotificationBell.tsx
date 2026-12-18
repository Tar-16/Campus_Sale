import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';
import type { AppNotification } from '../lib/trust';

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

  // Close on a click outside or Escape, as a menu would.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (wrapper.current && !wrapper.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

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
        className="relative inline-flex size-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path
            d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 min-w-4 rounded-full bg-rose-600 px-1 text-center text-[10px] leading-4 font-bold text-white"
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
          className="absolute inset-x-4 top-14 z-20 overflow-hidden sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-88 rounded-2xl border border-slate-200 bg-white shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Notifications</h2>
            <button
              type="button"
              disabled={count === 0 || readAll.isPending}
              onClick={() => readAll.mutate()}
              className="text-sm font-semibold text-brand-700 hover:underline disabled:text-slate-400 disabled:no-underline"
            >
              Mark all read
            </button>
          </div>
          {list.isPending ? (
            <p role="status" className="px-4 py-6 text-center text-sm text-slate-500">
              Loading…
            </p>
          ) : list.isError ? (
            <p className="px-4 py-6 text-center text-sm text-rose-700">
              Could not load notifications.
            </p>
          ) : list.data.items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-500">
              Nothing yet. Order updates and messages appear here.
            </p>
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
              {list.data.items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => go(n)}
                    className={`block w-full px-4 py-3 text-left text-sm hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none ${
                      n.read ? 'text-slate-600' : 'bg-brand-50/50 font-medium text-slate-900'
                    }`}
                  >
                    <span className="block">{n.body}</span>
                    <span className="mt-0.5 block text-xs font-normal text-slate-500">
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
