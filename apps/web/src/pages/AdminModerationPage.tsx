import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pinned } from '../components/Pinned';
import { PanelsSkeleton } from '../components/skeletons';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  FormError,
  Page,
  PageHeader,
  SectionTitle,
  TextLink,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';
import { type AdminReport, REPORT_REASONS } from '../lib/trust';

type Action =
  | { kind: 'hide'; listingId: string; reason: string }
  | { kind: 'restore'; listingId: string }
  | { kind: 'ban'; userId: string; reason: string }
  | { kind: 'unban'; userId: string }
  | { kind: 'dismiss'; reportId: string };

/** `errorToast` for the buttons that have no card of their own to show an error in. */
function useModerationAction(errorToast?: string) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { errorToast },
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

function ReportCard({ report, index }: { report: AdminReport; index: number }) {
  const act = useModerationAction();
  const [note, setNote] = useState(`Reported: ${REPORT_REASONS[report.reason]}`);
  const reason = note.trim().length >= 3 ? note.trim() : REPORT_REASONS[report.reason];
  const target = report.listing ? (
    <>
      Listing <TextLink to={`/listings/${report.listing.id}`}>{report.listing.title}</TextLink> by{' '}
      {report.listing.seller.name}
    </>
  ) : report.user ? (
    <>
      User <TextLink to={`/users/${report.user.id}`}>{report.user.name}</TextLink>{' '}
      <span className="text-muted">({report.user.email})</span>
    </>
  ) : (
    'Unknown target'
  );

  return (
    <li>
      <Pinned index={index} shape="row" className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="bad">{REPORT_REASONS[report.reason]}</Badge>
          {report.listing?.hidden ? <Badge>Hidden</Badge> : null}
          {report.user?.banned ? <Badge>Banned</Badge> : null}
          <span className="text-sm text-muted">
            by {report.reporter.name} · {formatAge(report.createdAt)}
          </span>
        </div>
        <p className="mt-2.5 text-[15px]">{target}</p>
        {report.details ? (
          <p className="mt-1 text-sm whitespace-pre-line text-muted">“{report.details}”</p>
        ) : null}

        <div className="mt-3">
          <Field
            label="Reason recorded with the action"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <FormError>
          {act.isError
            ? act.error instanceof ApiError && act.error.code === 'cannot_ban_demo_account'
              ? 'Everyone shares this demo account, so it cannot be banned.'
              : 'That did not work. Try again.'
            : null}
        </FormError>
        <div className="mt-4 flex flex-wrap gap-2.5">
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
      </Pinned>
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
  const act = useModerationAction('That did not work. Try again.');

  const none = (
    <p className="text-sm text-muted">
      {state.isPending ? 'Loading…' : state.isError ? 'Could not load this list.' : 'None.'}
    </p>
  );

  if (!isAdmin) return <EmptyState title="Admins only">This page is for moderators.</EmptyState>;

  return (
    <Page>
      <PageHeader title="Moderation" />
      <section className="space-y-5">
        <SectionTitle>Open reports</SectionTitle>
        {reports.isPending ? (
          <PanelsSkeleton label="Loading reports…" />
        ) : reports.isError ? (
          <ErrorState title="Could not load reports" onRetry={reports.refetch} />
        ) : reports.data.items.length === 0 ? (
          <EmptyState title="No open reports">Nothing waiting for review.</EmptyState>
        ) : (
          <ul className="space-y-7">
            {reports.data.items.map((r, index) => (
              <ReportCard key={r.id} report={r} index={index} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-5">
        <SectionTitle>Hidden listings</SectionTitle>
        {state.data?.hiddenListings.length ? (
          <Pinned shape="row" className="px-5 py-2">
            <ul className="divide-y-2 divide-dashed divide-rule">
              {state.data.hiddenListings.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2.5 py-3">
                  <div className="text-sm">
                    <TextLink to={`/listings/${l.id}`}>{l.title}</TextLink>
                    <span className="text-muted">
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
          </Pinned>
        ) : (
          none
        )}
      </section>

      <section className="space-y-5">
        <SectionTitle>Banned users</SectionTitle>
        {state.data?.bannedUsers.length ? (
          <Pinned shape="row" className="px-5 py-2">
            <ul className="divide-y-2 divide-dashed divide-rule">
              {state.data.bannedUsers.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2.5 py-3">
                  <div className="text-sm">
                    <span className="font-semibold">{u.name}</span>
                    <span className="text-muted">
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
          </Pinned>
        ) : (
          none
        )}
      </section>
    </Page>
  );
}
