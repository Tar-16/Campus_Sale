import { useQuery } from '@tanstack/react-query';
import { LinesSkeleton } from '../components/skeletons';
import { Pinned, StickyNote } from '../components/Pinned';
import { ButtonLink, EmptyState, ErrorState, Page, PageHeader } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';

function Stat({
  index,
  label,
  value,
  hint,
}: {
  index: number;
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <Pinned index={index} className="px-5 pt-6 pb-5">
      <p className="field-label">{label}</p>
      <p className="condensed mt-1.5 text-5xl leading-none font-extrabold">{formatPrice(value)}</p>
      <p className="mt-2 text-sm text-muted">{hint}</p>
    </Pinned>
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
          <div className="grid gap-7 sm:grid-cols-3">
            <Stat
              index={0}
              label="Released to you"
              value={earnings.data.releasedPaise}
              hint="After handover or the dispute window."
            />
            <Stat
              index={1}
              label="Held in escrow"
              value={earnings.data.heldPaise}
              hint="Paid by buyers, released after handover."
            />
            <Stat
              index={2}
              label="Platform fees"
              value={earnings.data.feesPaise}
              hint="Taken when escrow is released."
            />
          </div>
          {earnings.data.payoutsSimulated ? (
            <StickyNote degrees={-0.5} className="max-w-xl px-4.5 py-3.5 text-[15px]">
              <p>
                Payouts are simulated in this build: released money counts as paid out, and no bank
                transfer happens.
              </p>
            </StickyNote>
          ) : null}
          {earnings.data.entries.length === 0 ? (
            <EmptyState
              title="No earnings yet"
              action={<ButtonLink to="/listings/new">List something</ButtonLink>}
            >
              When a buyer confirms a handover, the money shows up here.
            </EmptyState>
          ) : (
            <Pinned index={1} shape="row" className="px-4 py-2 sm:px-5">
              <ul className="divide-y-2 divide-dashed divide-rule">
                {earnings.data.entries.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="condensed truncate text-xl leading-tight">{e.listingTitle}</p>
                      <p className="text-sm text-muted">
                        {new Date(e.createdAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </p>
                    </div>
                    <p className="condensed shrink-0 text-2xl font-extrabold text-done">
                      +{formatPrice(e.amountPaise)}
                    </p>
                  </li>
                ))}
              </ul>
            </Pinned>
          )}
        </>
      )}
    </Page>
  );
}
