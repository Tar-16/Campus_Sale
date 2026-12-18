import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EmptyState, Loading } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';

function Stat({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm font-medium text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{formatPrice(value)}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </div>
  );
}

/** What the seller has earned. Every figure is a sum over the API's ledger. */
export function EarningsPage() {
  const { api } = useAuth();
  const earnings = useQuery({ queryKey: ['earnings'], queryFn: () => api.earnings() });

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Earnings</h1>
      {earnings.isPending ? (
        <Loading label="Loading earnings…" />
      ) : earnings.isError ? (
        <EmptyState title="Could not load your earnings">
          Something went wrong talking to the server.
        </EmptyState>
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
              action={
                <Link
                  to="/listings/new"
                  className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
                >
                  List something
                </Link>
              }
            >
              When a buyer confirms a handover, the money shows up here.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-sm">
              {earnings.data.entries.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">{e.listingTitle}</p>
                    <p className="text-xs text-slate-500">
                      {new Date(e.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                  </div>
                  <p className="text-sm font-semibold text-emerald-700 tabular-nums">
                    +{formatPrice(e.amountPaise)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
