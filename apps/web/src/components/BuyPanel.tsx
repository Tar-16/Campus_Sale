import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { type Listing, formatPrice } from '../lib/listings';
import { type PaymentMode, orderErrorMessage } from '../lib/orders';
import { Button, Card, FormError } from './ui';

/**
 * Buy button and payment-mode choice on a listing page.
 *
 * Cash is offered only when the seller enabled it, and then only with the
 * disclaimer ticked: the API enforces both, the form just says so first.
 */
export function BuyPanel({ listing }: { listing: Listing }) {
  const { api } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PaymentMode>('ESCROW');
  const [accepted, setAccepted] = useState(false);
  const disclaimerId = useId();

  const buy = useMutation({
    mutationFn: () =>
      api.createOrder({
        listingId: listing.id,
        paymentMode: mode,
        ...(mode === 'CASH' ? { acceptCashDisclaimer: accepted } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
      await queryClient.invalidateQueries({ queryKey: ['listing', listing.id] });
      navigate('/orders?tab=buying');
    },
    onError: (e) => {
      // Someone else won the race: show the listing as it is now.
      if (e instanceof ApiError && e.code === 'listing_unavailable') {
        void queryClient.invalidateQueries({ queryKey: ['listing', listing.id] });
      }
    },
  });

  if (listing.status !== 'ACTIVE') {
    return (
      <p className="text-sm text-slate-600">
        {listing.status === 'RESERVED'
          ? 'Someone has reserved this item. It comes back if their order lapses.'
          : 'This item is no longer available.'}
      </p>
    );
  }

  if (!open) {
    return <Button onClick={() => setOpen(true)}>Buy for {formatPrice(listing.pricePaise)}</Button>;
  }

  const canSubmit = mode === 'ESCROW' || accepted;
  const error =
    buy.error instanceof ApiError
      ? orderErrorMessage(buy.error.code)
      : buy.error
        ? orderErrorMessage('')
        : null;

  return (
    <Card className="!p-4">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) buy.mutate();
        }}
      >
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-semibold text-slate-900">
            How do you want to pay?
          </legend>
          <label className="flex cursor-pointer gap-3 rounded-xl border border-slate-200 p-3 has-checked:border-brand-600">
            <input
              type="radio"
              name="paymentMode"
              value="ESCROW"
              checked={mode === 'ESCROW'}
              onChange={() => setMode('ESCROW')}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-medium text-slate-900">Pay online (escrow)</span>
              <span className="block text-xs text-slate-600">
                We hold the money until you both confirm the handover. Pay within the time limit or
                the reservation lapses.
              </span>
            </span>
          </label>
          {listing.cashEnabled ? (
            <label className="flex cursor-pointer gap-3 rounded-xl border border-slate-200 p-3 has-checked:border-brand-600">
              <input
                type="radio"
                name="paymentMode"
                value="CASH"
                checked={mode === 'CASH'}
                onChange={() => setMode('CASH')}
                className="mt-1"
              />
              <span>
                <span className="block text-sm font-medium text-slate-900">Cash in person</span>
                <span className="block text-xs text-slate-600">
                  Reserve the item and pay the seller when you meet.
                </span>
              </span>
            </label>
          ) : null}
        </fieldset>

        {mode === 'CASH' ? (
          <div className="flex gap-3 rounded-xl bg-amber-50 p-3">
            <input
              id={disclaimerId}
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-1"
            />
            <label htmlFor={disclaimerId} className="text-sm text-amber-900">
              I understand that Campus Sale does not handle or mediate cash orders: there is no
              escrow, refund or dispute process, and I pay the seller directly when we meet.
            </label>
          </div>
        ) : null}

        <FormError>{error}</FormError>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!canSubmit || buy.isPending}>
            {buy.isPending
              ? 'Placing order…'
              : mode === 'CASH'
                ? 'Reserve for cash meetup'
                : 'Place order'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Not now
          </Button>
        </div>
      </form>
    </Card>
  );
}
