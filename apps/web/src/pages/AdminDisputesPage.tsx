import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pinned } from '../components/Pinned';
import { PanelsSkeleton } from '../components/skeletons';
import {
  Button,
  EmptyState,
  ErrorState,
  FormError,
  Page,
  PageHeader,
  SectionTitle,
  TextArea,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import { orderErrorMessage } from '../lib/orders';
import type { Dispute } from '../lib/payments';

function DisputeCard({ dispute, index }: { dispute: Dispute; index: number }) {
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
    <li>
      <Pinned index={index} shape="row" className="space-y-4 p-5 sm:p-6">
        <div>
          <SectionTitle>{order.listing.title}</SectionTitle>
          <p className="mt-1.5 text-sm text-muted">
            {formatPrice(order.amountPaise)} · Buyer: {order.buyer.name} · Seller:{' '}
            {order.seller.name}
          </p>
        </div>
        <blockquote className="border-l-4 border-red bg-paper px-4 py-3 text-[15px]">
          {dispute.reason ?? 'No reason given.'}
        </blockquote>
        <TextArea
          label="Decision note"
          hint="Recorded in the order's audit log with your decision."
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex flex-wrap gap-2.5">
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
      </Pinned>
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
    <Page>
      <PageHeader
        title="Open disputes"
        description="Oldest first. The money stays held until you decide."
      />
      {disputes.isPending ? (
        <PanelsSkeleton label="Loading disputes…" />
      ) : disputes.isError ? (
        <ErrorState title="Could not load disputes" onRetry={disputes.refetch} />
      ) : disputes.data.items.length === 0 ? (
        <EmptyState title="No open disputes">Nothing needs a decision right now.</EmptyState>
      ) : (
        <ul className="space-y-7">
          {disputes.data.items.map((d, index) => (
            <DisputeCard key={d.order.id} dispute={d} index={index} />
          ))}
        </ul>
      )}
    </Page>
  );
}
