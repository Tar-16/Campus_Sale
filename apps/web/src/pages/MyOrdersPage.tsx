import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CoverImage } from '../components/ListingCard';
import { Badge, Button, EmptyState, FormError, Loading } from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import {
  DESTRUCTIVE_EVENTS,
  EVENT_LABELS,
  ORDER_STATUS,
  type Order,
  type OrderEvent,
  type OrderTab,
  orderErrorMessage,
} from '../lib/orders';
import { paymentErrorMessage } from '../lib/payments';

const TABS: { id: OrderTab; label: string }[] = [
  { id: 'buying', label: 'Buying' },
  { id: 'selling', label: 'Selling' },
];

function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Sends the browser to the provider's checkout. The mock's checkout is a page
 * of this app, reached through the router; a real provider's is elsewhere.
 */
function useGoToCheckout() {
  const navigate = useNavigate();
  return (url: string) => {
    const target = new URL(url, window.location.href);
    if (target.origin === window.location.origin) navigate(`${target.pathname}${target.search}`);
    else window.location.assign(target.href);
  };
}

/** One line on what happens next, from the viewer's side. */
function nextStep(order: Order): string | null {
  const other = order.viewerRole === 'buyer' ? order.seller.name : order.buyer.name;
  const deadline = order.expiresAt ? formatDeadline(order.expiresAt) : null;
  switch (order.status) {
    case 'pending_payment':
      return order.viewerRole === 'buyer'
        ? `Pay by ${deadline} or the reservation lapses.`
        : `Waiting for ${other} to pay (until ${deadline}).`;
    case 'paid_held':
      return order.viewerRole === 'buyer'
        ? `Paid; the money is held until you have the item. Meet ${other} at ${order.listing.location} and show your handover code.`
        : `${other} has paid; the money is held for you. Meet at ${order.listing.location} and enter their handover code to get paid.`;
    case 'disputed':
      return 'A dispute is open. An admin will decide whether to refund or release the money.';
    case 'reserved': {
      const mine = order.viewerRole === 'buyer' ? order.buyerConfirmedAt : order.sellerConfirmedAt;
      const theirs =
        order.viewerRole === 'buyer' ? order.sellerConfirmedAt : order.buyerConfirmedAt;
      if (mine && !theirs) return `You confirmed. Waiting for ${other} to confirm too.`;
      if (theirs && !mine) return `${other} confirmed the meetup. Confirm once you have met.`;
      return `Meet ${other} at ${order.listing.location} and pay in cash by ${deadline}.`;
    }
    default:
      return null;
  }
}

function OrderCard({ order }: { order: Order }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const status = ORDER_STATUS[order.status];
  const other = order.viewerRole === 'buyer' ? order.seller : order.buyer;

  const goToCheckout = useGoToCheckout();
  // One key per payment attempt on this card: a double click or a retried
  // request reopens the same checkout instead of starting a second payment.
  const [payKey] = useState(() => crypto.randomUUID());

  const act = useMutation({
    mutationFn: (event: OrderEvent) => api.orderEvent(order.id, event),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['orders'] }),
  });

  const pay = useMutation({
    mutationFn: () => api.openPayment(order.id, payKey),
    onSuccess: ({ checkout }) => goToCheckout(checkout.url),
    onError: () => queryClient.invalidateQueries({ queryKey: ['orders'] }),
  });

  const actions = order.allowedEvents.filter((e) => EVENT_LABELS[e]);
  const showPay = order.status === 'pending_payment' && order.viewerRole === 'buyer';
  // Escrow orders past payment have a page of their own: handover code, disputes.
  const hasOrderPage =
    order.paymentMode === 'ESCROW' && ['paid_held', 'disputed'].includes(order.status);
  const step = nextStep(order);
  const error = act.error ?? pay.error;

  return (
    <li className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <Link
        to={`/listings/${order.listing.id}`}
        className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100"
        aria-hidden="true"
        tabIndex={-1}
      >
        <CoverImage
          url={order.listing.coverImageUrl}
          title={order.listing.title}
          categorySlug={order.listing.categorySlug}
        />
      </Link>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900">
              <Link to={`/listings/${order.listing.id}`} className="hover:underline">
                {order.listing.title}
              </Link>
            </h2>
            <p className="text-sm text-slate-600">
              {formatPrice(order.amountPaise)} ·{' '}
              {order.paymentMode === 'CASH' ? 'Cash in person' : 'Escrow'} ·{' '}
              {order.viewerRole === 'buyer' ? 'Seller' : 'Buyer'}: {other.name}
            </p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>

        {step ? <p className="text-sm text-slate-700">{step}</p> : null}

        {showPay || hasOrderPage || actions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {showPay ? (
              <Button disabled={pay.isPending} onClick={() => pay.mutate()}>
                {pay.isPending ? 'Opening checkout…' : `Pay ${formatPrice(order.amountPaise)}`}
              </Button>
            ) : null}
            {hasOrderPage ? (
              <Link
                to={`/orders/${order.id}`}
                className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                {order.status === 'disputed'
                  ? 'View dispute'
                  : order.viewerRole === 'buyer'
                    ? 'Handover code'
                    : 'Enter handover code'}
              </Link>
            ) : null}
            {actions.map((event) => {
              const destructive = DESTRUCTIVE_EVENTS.includes(event);
              return (
                <Button
                  key={event}
                  variant={destructive ? 'danger' : 'primary'}
                  disabled={act.isPending}
                  onClick={() => {
                    if (
                      destructive &&
                      !window.confirm(`${EVENT_LABELS[event]}? This cannot be undone.`)
                    ) {
                      return;
                    }
                    act.mutate(event);
                  }}
                >
                  {EVENT_LABELS[event]}
                </Button>
              );
            })}
          </div>
        ) : null}
        <FormError>
          {error
            ? error === pay.error
              ? paymentErrorMessage(error instanceof ApiError ? error.code : '')
              : orderErrorMessage(error instanceof ApiError ? error.code : '')
            : null}
        </FormError>
      </div>
    </li>
  );
}

export function MyOrdersPage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab: OrderTab = params.get('tab') === 'selling' ? 'selling' : 'buying';

  const orders = useQuery({ queryKey: ['orders', tab], queryFn: () => api.orders(tab) });

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">My orders</h1>

      <div role="tablist" aria-label="Orders" className="flex gap-1 rounded-xl bg-slate-100 p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="orders-panel"
            onClick={() => setParams({ tab: t.id })}
            className={`min-h-10 flex-1 rounded-lg text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
              tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="orders-panel" aria-labelledby={`tab-${tab}`}>
        {orders.isPending ? (
          <Loading label="Loading orders…" />
        ) : orders.isError ? (
          <EmptyState title="Could not load your orders">
            Something went wrong talking to the server.
          </EmptyState>
        ) : orders.data.items.length === 0 ? (
          <EmptyState
            title={tab === 'buying' ? 'Nothing bought yet' : 'Nothing sold yet'}
            action={
              tab === 'buying' ? (
                <Link
                  to="/"
                  className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
                >
                  Browse listings
                </Link>
              ) : undefined
            }
          >
            {tab === 'buying'
              ? 'Orders you place show up here.'
              : 'When someone buys one of your listings, it shows up here.'}
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {orders.data.items.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
