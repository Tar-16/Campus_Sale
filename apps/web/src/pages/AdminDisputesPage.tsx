import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, EmptyState, FormError, Loading, TextArea } from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import { orderErrorMessage } from '../lib/orders';
import type { Dispute } from '../lib/payments';

function DisputeCard({ dispute }: { dispute: Dispute }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const resolve = useMutation({
    mutationFn: (decision: 'refund' | 'release') =>
      api.resolveDispute(dispute.order.id, decision, note.trim()),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['admin-disputes'] }),
  });
  const { order } = dispute;

  const decide = (decision: 'refund' | 'release') => {
    const what =
      decision === 'refund'
        ? `Refund ${formatPrice(order.amountPaise)} to ${order.buyer.name}`
        : `Release ${formatPrice(order.amountPaise)} to ${order.seller.name}`;
    if (window.confirm(`${what}? This cannot be undone.`)) resolve.mutate(decision);
  };

  return (
    <li className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{order.listing.title}</h2>
        <p className="text-sm text-slate-600">
          {formatPrice(order.amountPaise)} · Buyer: {order.buyer.name} · Seller: {order.seller.name}
        </p>
      </div>
      <blockquote className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800">
        {dispute.reason ?? 'No reason given.'}
      </blockquote>
      <TextArea
        label="Decision note"
        hint="Recorded in the order's audit log with your decision."
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="danger"
          disabled={note.trim().length < 3 || resolve.isPending}
          onClick={() => decide('refund')}
        >
          Refund buyer
        </Button>
        <Button
          disabled={note.trim().length < 3 || resolve.isPending}
          onClick={() => decide('release')}
        >
          Release to seller
        </Button>
      </div>
      <FormError>
        {resolve.error
          ? orderErrorMessage(resolve.error instanceof ApiError ? resolve.error.code : '')
          : null}
      </FormError>
    </li>
  );
}

/** Admins: open disputes, oldest first, each decided as a refund or a release. */
export function AdminDisputesPage() {
  const { api, user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const disputes = useQuery({
    queryKey: ['admin-disputes'],
    queryFn: () => api.adminDisputes(),
    enabled: isAdmin,
  });

  if (!isAdmin) {
    return <EmptyState title="Admins only">This page is for dispute reviewers.</EmptyState>;
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Open disputes</h1>
      {disputes.isPending ? (
        <Loading label="Loading disputes…" />
      ) : disputes.isError ? (
        <EmptyState title="Could not load disputes">
          Something went wrong talking to the server.
        </EmptyState>
      ) : disputes.data.items.length === 0 ? (
        <EmptyState title="No open disputes">Nothing needs a decision right now.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {disputes.data.items.map((d) => (
            <DisputeCard key={d.order.id} dispute={d} />
          ))}
        </ul>
      )}
    </div>
  );
}
