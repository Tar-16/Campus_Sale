import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import {
  DESTRUCTIVE_EVENTS,
  EVENT_LABELS,
  type Order,
  type OrderEvent,
  orderErrorMessage,
} from '../lib/orders';
import { paymentErrorMessage } from '../lib/payments';
import { Button, FormError } from './ui';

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

/**
 * The one-click things the viewer can do to an order: pay, confirm a cash
 * meetup, cancel. Shared by the list and the order's own page. `children` is
 * extra buttons for the same row.
 */
export function OrderActions({ order, children }: { order: Order; children?: ReactNode }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const goToCheckout = useGoToCheckout();
  // One key per payment attempt here: a double click or a retried request
  // reopens the same checkout instead of starting a second payment.
  const [payKey] = useState(() => crypto.randomUUID());

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
      queryClient.invalidateQueries({ queryKey: ['order', order.id] }),
    ]);

  const act = useMutation({
    mutationFn: (event: OrderEvent) => api.orderEvent(order.id, event),
    onSettled: refresh,
  });
  const pay = useMutation({
    mutationFn: () => api.openPayment(order.id, payKey),
    onSuccess: ({ checkout }) => goToCheckout(checkout.url),
    onError: refresh,
  });

  const showPay = order.status === 'pending_payment' && order.viewerRole === 'buyer';
  const actions = order.allowedEvents.filter((e) => EVENT_LABELS[e]);
  const destructive = actions.filter((e) => DESTRUCTIVE_EVENTS.includes(e));
  const primary = actions.filter((e) => !DESTRUCTIVE_EVENTS.includes(e));
  const error = act.error ?? pay.error;

  const run = (event: OrderEvent) => {
    if (
      destructive.includes(event) &&
      !window.confirm(`${EVENT_LABELS[event]}? This cannot be undone.`)
    )
      return;
    act.mutate(event);
  };

  return (
    <>
      {showPay || children || actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {showPay ? (
            <Button disabled={pay.isPending} onClick={() => pay.mutate()}>
              {pay.isPending ? 'Opening checkout…' : `Pay ${formatPrice(order.amountPaise)}`}
            </Button>
          ) : null}
          {primary.map((event) => (
            <Button key={event} disabled={act.isPending} onClick={() => run(event)}>
              {EVENT_LABELS[event]}
            </Button>
          ))}
          {children}
          {destructive.map((event) => (
            <Button
              key={event}
              variant="danger"
              disabled={act.isPending}
              onClick={() => run(event)}
            >
              {EVENT_LABELS[event]}
            </Button>
          ))}
        </div>
      ) : null}
      <FormError>
        {error
          ? (error === pay.error ? paymentErrorMessage : orderErrorMessage)(
              error instanceof ApiError ? error.code : '',
            )
          : null}
      </FormError>
    </>
  );
}
