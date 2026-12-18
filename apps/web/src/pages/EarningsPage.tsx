import { useQuery } from '@tanstack/react-query';
import { LinesSkeleton } from '../components/skeletons';
import { ButtonLink, Card, EmptyState, ErrorState, Page, PageHeader } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';

function Stat({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <Card padding="sm">
      <p className="text-sm font-medium text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{formatPrice(value)}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </Card>
  );
}

/** What the seller has earned. Every figure is a sum over the API's ledger. */
export function EarningsPage() {
  const { api } = useAuth();
  const earnings = useQuery({ queryKey: ['earnings'], queryFn: () => api.earnings() });

  return (
    <Page>
      <PageHeader title="Earnings" />
      {earnings.isPending ? (
        <LinesSkeleton label="Loading earnings…" />
      ) : earnings.isError ? (
        <ErrorState title="Could not load your earnings" onRetry={earnings.refetch} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat
              label="Released to you"
              value={earnings.data.releasedPaise}
              hint="After handover or the dispute window."
            />
            <Stat
              label="Held in escrow"
              value={earnings.data.heldPaise}
              hint="Paid by buyers, released after handover."
            />
            <Stat
              label="Platform fees"
              value={earnings.data.feesPaise}
              hint="Taken when escrow is released."
            />
          </div>
          {earnings.data.payoutsSimulated ? (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Payouts are simulated in this build: released money counts as paid out, and no bank
              transfer happens.
            </p>
          ) : null}
          {earnings.data.entries.length === 0 ? (
            <EmptyState
              title="No earnings yet"
              action={<ButtonLink to="/listings/new">List something</ButtonLink>}
            >
              When a buyer confirms a handover, the money shows up here.
            </EmptyState>
          ) : (
            <Card padding="none">
              <ul className="divide-y divide-slate-100">
                {earnings.data.entries.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {e.listingTitle}
                      </p>
                      <p className="text-xs text-slate-500">
                        {new Date(e.createdAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-semibold text-emerald-700 tabular-nums">
                      +{formatPrice(e.amountPaise)}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
