import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { OrderReviews } from '../components/Reviews';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FormError,
  Loading,
  TextArea,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import { ORDER_STATUS, type Order, orderErrorMessage } from '../lib/orders';
import { paymentErrorMessage } from '../lib/payments';

const errorText = (e: unknown) =>
  e instanceof ApiError
    ? e.code in { illegal_transition: 1, actor_not_allowed: 1 }
      ? orderErrorMessage(e.code)
      : paymentErrorMessage(e.code, e.body)
    : paymentErrorMessage('');

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Buyer: the code to give the seller once they have the item. */
function HandoverCodePanel({ order }: { order: Order }) {
  const { api } = useAuth();
  const issue = useMutation({ mutationFn: () => api.issueHandoverCode(order.id) });

  return (
    <Card>
      <h2 className="text-base font-semibold text-slate-900">Your handover code</h2>
      <p className="mt-1 text-sm text-slate-600">
        Meet {order.seller.name} at {order.listing.location}. Check the item first, then read this
        code out to them. Entering it releases your payment to the seller, so never share it before
        you have the item.
      </p>
      {issue.data ? (
        <div className="mt-4 space-y-3">
          <p
            className="rounded-xl bg-slate-900 py-4 text-center font-mono text-4xl font-bold tracking-[0.4em] text-white"
            aria-label={`Handover code ${issue.data.code.split('').join(' ')}`}
          >
            {issue.data.code}
          </p>
          <p className="text-xs text-slate-500">
            Only the newest code works. Showing a new one cancels this one.
          </p>
          <Button variant="secondary" disabled={issue.isPending} onClick={() => issue.mutate()}>
            Show a new code
          </Button>
        </div>
      ) : (
        <div className="mt-4">
          <Button disabled={issue.isPending} onClick={() => issue.mutate()}>
            {issue.isPending ? 'Getting code…' : 'Show handover code'}
          </Button>
        </div>
      )}
      <div className="mt-3">
        <FormError>{issue.error ? errorText(issue.error) : null}</FormError>
      </div>
    </Card>
  );
}

/** Seller: enter the buyer's code to complete the order and get paid. */
function HandoverEntry({ order }: { order: Order }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const submit = useMutation({
    mutationFn: () => api.submitHandoverCode(order.id, code),
    onSuccess: ({ order: updated }) => {
      queryClient.setQueryData(['order', order.id], { order: updated });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['earnings'] });
    },
  });

  return (
    <Card>
      <h2 className="text-base font-semibold text-slate-900">Enter the buyer&apos;s code</h2>
      <p className="mt-1 text-sm text-slate-600">
        Hand over the item, then ask {order.buyer.name} for their 6-digit code. The right code
        completes the order and releases {formatPrice(order.amountPaise)} to you.
      </p>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field
          label="Handover code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="font-mono text-lg tracking-widest"
        />
        <Button type="submit" disabled={code.length !== 6 || submit.isPending}>
          {submit.isPending ? 'Checking…' : 'Confirm handover'}
        </Button>
        <FormError>{submit.error ? errorText(submit.error) : null}</FormError>
      </form>
    </Card>
  );
}

/** Buyer: something is wrong; an admin decides. */
function DisputeForm({ order }: { order: Order }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const raise = useMutation({
    mutationFn: () => api.raiseDispute(order.id, reason.trim()),
    onSuccess: ({ order: updated }) => {
      queryClient.setQueryData(['order', order.id], { order: updated });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });

  return (
    <Card>
      <h2 className="text-base font-semibold text-slate-900">Something wrong?</h2>
      <p className="mt-1 text-sm text-slate-600">
        {order.disputeDeadlineAt
          ? `You can raise a dispute until ${formatTime(order.disputeDeadlineAt)}. After that the payment is released to the seller automatically.`
          : 'You can raise a dispute while the money is held.'}
      </p>
      {open ? (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            raise.mutate();
          }}
        >
          <TextArea
            label="What went wrong?"
            hint="At least 10 characters. An admin reads this and decides whether to refund you or pay the seller."
            rows={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="danger"
              disabled={reason.trim().length < 10 || raise.isPending}
            >
              Raise dispute
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Never mind
            </Button>
          </div>
          <FormError>{raise.error ? errorText(raise.error) : null}</FormError>
        </form>
      ) : (
        <div className="mt-4">
          <Button variant="danger" onClick={() => setOpen(true)}>
            Raise a dispute
          </Button>
        </div>
      )}
    </Card>
  );
}

/** One order: the handover code (buyer), code entry (seller) and disputes. */
export function OrderPage() {
  const { id = '' } = useParams();
  const { api } = useAuth();
  const order = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    enabled: id !== '',
  });

  if (order.isPending) return <Loading label="Loading order…" />;
  if (order.isError) {
    return (
      <EmptyState
        title="Order not found"
        action={
          <Link
            to="/orders"
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
          >
            Back to my orders
          </Link>
        }
      />
    );
  }

  const o = order.data.order;
  const status = ORDER_STATUS[o.status];
  const other = o.viewerRole === 'buyer' ? o.seller : o.buyer;
  const isBuyer = o.viewerRole === 'buyer';

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link to="/orders" className="text-sm font-medium text-brand-700 hover:underline">
        ← My orders
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{o.listing.title}</h1>
          <p className="text-sm text-slate-600">
            {formatPrice(o.amountPaise)} · {isBuyer ? 'Seller' : 'Buyer'}: {other.name}
          </p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>

      <MessageOtherSide orderId={o.id} name={other.name} />

      {o.status === 'paid_held' && isBuyer ? <HandoverCodePanel order={o} /> : null}
      {o.allowedEvents.includes('confirm_handover') ? <HandoverEntry order={o} /> : null}
      {o.allowedEvents.includes('raise_dispute') ? <DisputeForm order={o} /> : null}

      {o.status === 'paid_held' && !isBuyer && o.disputeDeadlineAt ? (
        <p className="text-sm text-slate-600">
          If the buyer raises no dispute, the payment is released to you automatically on{' '}
          {formatTime(o.disputeDeadlineAt)}.
        </p>
      ) : null}
      {o.status === 'disputed' ? (
        <Card>
          <p className="text-sm text-slate-700" role="status">
            A dispute is open. The money stays held while an admin reviews it and decides whether to
            refund the buyer or release it to the seller.
          </p>
        </Card>
      ) : null}
      {o.status === 'completed' ? (
        <Card>
          <p className="text-sm font-medium text-emerald-800" role="status">
            {isBuyer
              ? 'Handover complete. Enjoy your purchase.'
              : `Handover complete. ${formatPrice(o.amountPaise)} has been released to you.`}
          </p>
        </Card>
      ) : null}
      {o.status === 'refunded' ? (
        <Card>
          <p className="text-sm text-slate-700" role="status">
            This order was refunded to the buyer.
          </p>
        </Card>
      ) : null}
      {o.status === 'completed' ? <OrderReviews orderId={o.id} otherName={other.name} /> : null}
    </div>
  );
}

/** Opens (or creates) the order's conversation and goes to it. */
function MessageOtherSide({ orderId, name }: { orderId: string; name: string }) {
  const { api } = useAuth();
  const navigate = useNavigate();
  const open = useMutation({
    mutationFn: () => api.openOrderConversation(orderId),
    onSuccess: ({ conversation }) => void navigate(`/messages/${conversation.id}`),
  });
  return (
    <Button variant="secondary" disabled={open.isPending} onClick={() => open.mutate()}>
      Message {name}
    </Button>
  );
}
