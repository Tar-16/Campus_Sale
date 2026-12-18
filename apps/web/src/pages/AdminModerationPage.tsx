import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Card, EmptyState, FormError, Loading } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';
import { type AdminReport, REPORT_REASONS } from '../lib/trust';

type Action =
  | { kind: 'hide'; listingId: string; reason: string }
  | { kind: 'restore'; listingId: string }
  | { kind: 'ban'; userId: string; reason: string }
  | { kind: 'unban'; userId: string }
  | { kind: 'dismiss'; reportId: string };

function useModerationAction() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (a: Action) => {
      switch (a.kind) {
        case 'hide':
          return api.hideListing(a.listingId, a.reason);
        case 'restore':
          return api.restoreListing(a.listingId);
        case 'ban':
          return api.banUser(a.userId, a.reason);
        case 'unban':
          return api.unbanUser(a.userId);
        case 'dismiss':
          return api.dismissReport(a.reportId);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-moderation'] });
    },
  });
}

function ReportCard({ report }: { report: AdminReport }) {
  const act = useModerationAction();
  const [note, setNote] = useState(`Reported: ${REPORT_REASONS[report.reason]}`);
  const reason = note.trim().length >= 3 ? note.trim() : REPORT_REASONS[report.reason];
  const target = report.listing ? (
    <>
      Listing{' '}
      <Link
        to={`/listings/${report.listing.id}`}
        className="font-semibold text-brand-700 hover:underline"
      >
        {report.listing.title}
      </Link>{' '}
      by {report.listing.seller.name}
    </>
  ) : report.user ? (
    <>
      User{' '}
      <Link
        to={`/users/${report.user.id}`}
        className="font-semibold text-brand-700 hover:underline"
      >
        {report.user.name}
      </Link>{' '}
      <span className="text-slate-500">({report.user.email})</span>
    </>
  ) : (
    'Unknown target'
  );

  return (
    <li>
      <Card className="!p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="bad">{REPORT_REASONS[report.reason]}</Badge>
          {report.listing?.hidden ? <Badge>Hidden</Badge> : null}
          {report.user?.banned ? <Badge>Banned</Badge> : null}
          <span className="text-xs text-slate-500">
            by {report.reporter.name} · {formatAge(report.createdAt)}
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-800">{target}</p>
        {report.details ? (
          <p className="mt-1 text-sm whitespace-pre-line text-slate-600">“{report.details}”</p>
        ) : null}

        <label
          className="mt-3 block text-xs font-medium text-slate-600"
          htmlFor={`note-${report.id}`}
        >
          Reason recorded with the action
        </label>
        <input
          id={`note-${report.id}`}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
        />
        <FormError>{act.isError ? 'That did not work. Try again.' : null}</FormError>
        <div className="mt-3 flex flex-wrap gap-2">
          {report.listing ? (
            report.listing.hidden ? (
              <Button
                variant="secondary"
                disabled={act.isPending}
                onClick={() => act.mutate({ kind: 'restore', listingId: report.listing!.id })}
              >
                Restore listing
              </Button>
            ) : (
              <Button
                variant="danger"
                disabled={act.isPending}
                onClick={() => act.mutate({ kind: 'hide', listingId: report.listing!.id, reason })}
              >
                Hide listing
              </Button>
            )
          ) : null}
          {report.user ? (
            report.user.banned ? (
              <Button
                variant="secondary"
                disabled={act.isPending}
                onClick={() => act.mutate({ kind: 'unban', userId: report.user!.id })}
              >
                Unban user
              </Button>
            ) : (
              <Button
                variant="danger"
                disabled={act.isPending}
                onClick={() => act.mutate({ kind: 'ban', userId: report.user!.id, reason })}
              >
                Ban user
              </Button>
            )
          ) : null}
          <Button
            variant="ghost"
            disabled={act.isPending}
            onClick={() => act.mutate({ kind: 'dismiss', reportId: report.id })}
          >
            Dismiss
          </Button>
        </div>
      </Card>
    </li>
  );
}

/** Admin: the report queue, plus everything currently hidden or banned. */
export function AdminModerationPage() {
  const { api, user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const reports = useQuery({
    queryKey: ['admin-reports'],
    queryFn: () => api.adminReports('OPEN'),
    enabled: isAdmin,
  });
  const state = useQuery({
    queryKey: ['admin-moderation'],
    queryFn: () => api.moderationState(),
    enabled: isAdmin,
  });
  const act = useModerationAction();

  if (!isAdmin) return <EmptyState title="Admins only" />;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Moderation</h1>
        <h2 className="text-base font-semibold text-slate-900">Open reports</h2>
        {reports.isPending ? (
          <Loading label="Loading reports…" />
        ) : reports.isError ? (
          <EmptyState title="Could not load reports" />
        ) : reports.data.items.length === 0 ? (
          <EmptyState title="No open reports">Nothing waiting for review.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {reports.data.items.map((r) => (
              <ReportCard key={r.id} report={r} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Hidden listings</h2>
        {state.data?.hiddenListings.length ? (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {state.data.hiddenListings.map((l) => (
              <li
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="text-sm">
                  <Link
                    to={`/listings/${l.id}`}
                    className="font-semibold text-brand-700 hover:underline"
                  >
                    {l.title}
                  </Link>
                  <span className="text-slate-500">
                    {' '}
                    by {l.seller.name} · {l.reason ?? 'no reason'} · {formatAge(l.hiddenAt)}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ kind: 'restore', listingId: l.id })}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">None.</p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Banned users</h2>
        {state.data?.bannedUsers.length ? (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {state.data.bannedUsers.map((u) => (
              <li
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="text-sm">
                  <span className="font-semibold text-slate-900">{u.name}</span>
                  <span className="text-slate-500">
                    {' '}
                    ({u.email}) · {u.reason ?? 'no reason'} · {formatAge(u.bannedAt)}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ kind: 'unban', userId: u.id })}
                >
                  Unban
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">None.</p>
        )}
      </section>
    </div>
  );
}
