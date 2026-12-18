import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ChatPanel } from '../components/ChatPanel';
import { CoverImage } from '../components/ListingCard';
import { OrderActions } from '../components/OrderActions';
import { OrderProgress } from '../components/OrderProgress';
import { Pinned, PriceSticker, StickyNote } from '../components/Pinned';
import { OrderReviews } from '../components/Reviews';
import { PanelsSkeleton } from '../components/skeletons';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Field,
  FormError,
  Page,
  PageHeader,
  SectionTitle,
  TextArea,
  TextLink,
  VerifiedTag,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime, formatPrice } from '../lib/listings';
import { ORDER_STATUS, type Order, nextStep, orderErrorMessage } from '../lib/orders';
import { paymentErrorMessage } from '../lib/payments';

const errorText = (e: unknown) =>
  e instanceof ApiError
    ? e.code in { illegal_transition: 1, actor_not_allowed: 1 }
      ? orderErrorMessage(e.code)
      : paymentErrorMessage(e.code, e.body)
    : paymentErrorMessage('');

/** Buyer: the code to give the seller once they have the item. `children` is extra buttons. */
function HandoverCodePanel({ order, children }: { order: Order; children?: ReactNode }) {
  const { api } = useAuth();
  const issue = useMutation({ mutationFn: () => api.issueHandoverCode(order.id) });
  const code = issue.data?.code;

  return (
    <StickyNote degrees={-0.6} className="px-5 py-6 sm:px-7">
      <h2 className="eyebrow">Your handover code</h2>
      {code ? (
        <p
          className="condensed mt-1.5 mb-1 text-[56px] leading-none font-extrabold tracking-[0.14em] sm:text-[72px]"
          aria-label={`Handover code ${code.split('').join(' ')}`}
        >
          {code.slice(0, 3)}
          <span className="ml-[0.2em]">{code.slice(3)}</span>
        </p>
      ) : null}
      <p className="mt-1.5 text-[15px] leading-normal">
        Show this to {order.seller.name} once you have checked the item. Entering it releases{' '}
        {formatPrice(order.amountPaise)} to them, so{' '}
        <strong className="font-semibold">never share it before you have the item</strong>.
      </p>
      {code ? (
        <p className="mt-1.5 text-[13px] text-muted">
          Only the newest code works. Showing a new one cancels this one.
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2.5">
        <Button disabled={issue.isPending} onClick={() => issue.mutate()}>
          {code ? 'New code' : issue.isPending ? 'Getting code…' : 'Show handover code'}
        </Button>
        {children}
      </div>
      <div className="mt-3 empty:hidden">
        <FormError>{issue.error ? errorText(issue.error) : null}</FormError>
      </div>
    </StickyNote>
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
    <StickyNote degrees={-0.6} className="px-5 py-6 sm:px-7">
      <h2 className="eyebrow">Enter the buyer&apos;s code</h2>
      <p className="mt-1.5 text-[15px] leading-normal">
        Hand over the item, then ask {order.buyer.name} for their 6-digit code. The right code
        completes the order and releases {formatPrice(order.amountPaise)} to you.
      </p>
      <form
        className="mt-4 space-y-4"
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
          className="max-w-60 font-display text-3xl font-extrabold tracking-[0.14em]"
        />
        <Button type="submit" disabled={code.length !== 6 || submit.isPending}>
          {submit.isPending ? 'Checking…' : 'Confirm handover'}
        </Button>
        <FormError>{submit.error ? errorText(submit.error) : null}</FormError>
      </form>
    </StickyNote>
  );
}

/** Buyer: something is wrong; an admin decides. */
function DisputeForm({ order, onClose }: { order: Order; onClose: () => void }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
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
      <SectionTitle>Something wrong?</SectionTitle>
      <p className="mt-2 text-[15px]">
        {order.disputeDeadlineAt
          ? `You can raise a dispute until ${formatDateTime(order.disputeDeadlineAt)}. After that the payment is released to the seller automatically.`
          : 'You can raise a dispute while the money is held.'}
      </p>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          raise.mutate();
        }}
      >
        <TextArea
          label="What went wrong?"
          hint="At least 10 characters. An admin reads this and decides whether to refund you or pay the seller."
          rows={4}
          // The button that opened this form is gone, so focus has to go somewhere.
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex flex-wrap gap-2.5">
          <Button
            type="submit"
            variant="danger"
            disabled={reason.trim().length < 10 || raise.isPending}
          >
            Raise dispute
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Never mind
          </Button>
        </div>
        <FormError>{raise.error ? errorText(raise.error) : null}</FormError>
      </form>
    </Card>
  );
}

/**
 * The order's chat, once one exists. Until then a button starts it, because
 * opening the page alone should not create a conversation.
 */
function OrderChat({ order, name }: { order: Order; name: string }) {
  const { api } = useAuth();
  const conversations = useQuery({
    queryKey: ['conversations'],
    queryFn: () => api.conversations(),
  });
  const conversation = conversations.data?.items.find((c) => c.orderId === order.id);
  const title = <SectionTitle>Chat with {name}</SectionTitle>;

  if (conversation) {
    return (
      <ChatPanel
        conversation={conversation}
        header={
          <div className="flex items-center justify-between gap-3 border-b-2 border-dashed border-rule px-4 py-4 sm:px-6">
            {title}
            <TextLink to={`/messages/${conversation.id}`} className="shrink-0 text-sm">
              Open messages
            </TextLink>
          </div>
        }
      />
    );
  }
  return (
    <Card className="space-y-4">
      {title}
      <p className="text-[15px] text-muted">
        Agree on a time and place. Messages about this order show up here.
      </p>
      <MessageOtherSide orderId={order.id} name={name} />
    </Card>
  );
}

/** The item as it hangs on the board, with who is on the other side. */
function OrderItem({ order }: { order: Order }) {
  const other = order.viewerRole === 'seller' ? order.buyer : order.seller;
  return (
    <Pinned index={1} className="p-3.5 pb-4.5">
      <div className="aspect-4/3">
        <CoverImage url={order.listing.coverImageUrl} />
      </div>
      <PriceSticker index={1}>{formatPrice(order.amountPaise)}</PriceSticker>
      <p className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
        <strong className="font-semibold">{other.name}</strong>
        <VerifiedTag />
      </p>
      <p className="mt-1 text-sm text-muted">
        {order.viewerRole === 'seller' ? 'Buyer' : 'Seller'} · Meet at {order.listing.location}
      </p>
    </Pinned>
  );
}

/** What the total line of the payment summary is called, by status. */
const TOTAL_LABEL: Record<Order['status'], string> = {
  pending_payment: 'To pay',
  paid_held: 'Paid (held)',
  disputed: 'Paid (held)',
  reserved: 'Cash at the meetup',
  completed: 'Paid',
  refunded: 'Refunded',
  expired: 'Not charged',
  cancelled: 'Not charged',
  no_show: 'Not charged',
};

function PaymentSummary({ order }: { order: Order }) {
  const cash = order.paymentMode === 'CASH';
  return (
    <Card>
      <SectionTitle>Payment</SectionTitle>
      <dl className="mt-3.5 space-y-2 text-[15px]">
        <div className="flex justify-between gap-3">
          <dt>Item</dt>
          <dd>{formatPrice(order.amountPaise)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Method</dt>
          <dd>{cash ? 'Cash in person' : 'Escrow'}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 border-t-2 border-dashed border-rule pt-2.5">
          <dt className="font-semibold">{TOTAL_LABEL[order.status]}</dt>
          <dd className="condensed text-[22px] leading-none font-extrabold">
            {formatPrice(order.amountPaise)}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-[13px] text-muted">
        {cash
          ? 'Paid between the two of you. Campus Sale does not handle cash.'
          : `${order.viewerRole === 'seller' ? 'Any platform fee is taken when escrow is released. ' : ''}Test payment · no real money moved`}
      </p>
    </Card>
  );
}

/** One order: the handover code (buyer), code entry (seller) and disputes. */
export function OrderPage() {
  const { id = '' } = useParams();
  const { api } = useAuth();
  const [disputing, setDisputing] = useState(false);
  const order = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    enabled: id !== '',
  });

  if (order.isPending) {
    return (
      <Page>
        <PanelsSkeleton label="Loading order…" />
      </Page>
    );
  }
  if (order.isError) {
    const missing = order.error instanceof ApiError && [400, 404].includes(order.error.status);
    if (!missing) return <ErrorState title="Could not load this order" onRetry={order.refetch} />;
    return (
      <EmptyState
        title="Order not found"
        action={<ButtonLink to="/orders">Back to my orders</ButtonLink>}
      >
        It does not exist, or it belongs to someone else.
      </EmptyState>
    );
  }

  const o = order.data.order;
  const status = ORDER_STATUS[o.status];
  const isBuyer = o.viewerRole === 'buyer';
  const isAdmin = o.viewerRole === 'admin';
  const other = isBuyer ? o.seller : o.buyer;
  const open = ['pending_payment', 'paid_held', 'disputed', 'reserved'].includes(o.status);
  const canDispute = o.allowedEvents.includes('raise_dispute');
  const deadline = o.disputeDeadlineAt ? formatDateTime(o.disputeDeadlineAt) : null;
  const parties = isAdmin
    ? `${o.buyer.name} is buying from ${o.seller.name}`
    : isBuyer
      ? `You're buying from ${o.seller.name}`
      : `You're selling to ${o.buyer.name}`;

  return (
    <Page>
      <PageHeader
        title={o.listing.title}
        back={{ to: '/orders', label: 'All orders' }}
        badge={<Badge tone={status.tone}>{status.label}</Badge>}
        description={`Order #${o.id.slice(0, 8).toUpperCase()} · ${parties} · ${o.paymentMode === 'CASH' ? 'Cash in person' : 'Escrow'}`}
      />

      <OrderProgress order={o}>
        <div className="space-y-1.5 text-[15px]" role="status">
          <p>
            <strong className="font-semibold">
              {open ? 'What happens next:' : 'What happened:'}
            </strong>{' '}
            <span>{nextStep(o)}</span>
          </p>
          {canDispute && deadline ? (
            <p>
              If something is wrong, raise a dispute before {deadline} and the money stays held.
            </p>
          ) : null}
          {o.status === 'paid_held' && o.viewerRole === 'seller' && deadline ? (
            <p>
              If the buyer raises no dispute, the payment is released to you automatically on{' '}
              {deadline}.
            </p>
          ) : null}
        </div>
        {/* Admins decide disputes on their own page, where a note is required. */}
        {isAdmin ? (
          <ButtonLink to="/admin/disputes" variant="secondary">
            Open disputes
          </ButtonLink>
        ) : (
          <OrderActions order={o} />
        )}
      </OrderProgress>

      <div className="flex flex-col items-start gap-8 lg:flex-row">
        <div className="w-full min-w-0 flex-1 space-y-7 empty:hidden">
          {o.status === 'paid_held' && isBuyer ? (
            <HandoverCodePanel order={o}>
              {canDispute && !disputing ? (
                <Button variant="danger" onClick={() => setDisputing(true)}>
                  Raise dispute
                </Button>
              ) : null}
            </HandoverCodePanel>
          ) : null}
          {canDispute && disputing ? (
            <DisputeForm order={o} onClose={() => setDisputing(false)} />
          ) : null}
          {o.allowedEvents.includes('confirm_handover') ? <HandoverEntry order={o} /> : null}
          {o.status === 'completed' ? <OrderReviews orderId={o.id} otherName={other.name} /> : null}
          {isAdmin ? null : <OrderChat order={o} name={other.name} />}
        </div>
        <div className="w-full shrink-0 space-y-7 lg:w-80">
          <OrderItem order={o} />
          <PaymentSummary order={o} />
        </div>
      </div>
    </Page>
  );
}

/** Opens (or creates) the order's conversation and goes to it. */
function MessageOtherSide({ orderId, name }: { orderId: string; name: string }) {
  const { api } = useAuth();
  const navigate = useNavigate();
  const open = useMutation({
    mutationFn: () => api.openOrderConversation(orderId),
    onSuccess: ({ conversation }) => void navigate(`/messages/${conversation.id}`),
    meta: { errorToast: 'Could not open the chat. Try again.' },
  });
  return (
    <Button variant="secondary" disabled={open.isPending} onClick={() => open.mutate()}>
      Message {name}
    </Button>
  );
}
