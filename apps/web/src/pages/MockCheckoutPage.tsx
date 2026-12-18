import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { PanelsSkeleton } from '../components/skeletons';
import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  FormError,
  Page,
  TextLink,
  useDocumentTitle,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime, formatPrice } from '../lib/listings';
import { type AppliedPayment, paymentErrorMessage } from '../lib/payments';

/** What happened, in the buyer's words, once the API has applied the result. */
function Outcome({ applied, expiresAt }: { applied: AppliedPayment; expiresAt: string | null }) {
  const orderId = applied.order.id;
  switch (applied.outcome) {
    case 'captured':
    case 'already_captured':
      return (
        <div className="space-y-3" role="status">
          <h2 className="text-lg font-semibold text-emerald-800">Payment received</h2>
          <p className="text-sm text-slate-700">
            The money is held in escrow. The seller is paid only after you meet and give them your
            handover code.
          </p>
          <ButtonLink to={`/orders/${orderId}`}>Go to the order</ButtonLink>
        </div>
      );
    case 'refunded':
    case 'already_refunded':
      return (
        <div className="space-y-3" role="status">
          <h2 className="text-lg font-semibold text-slate-900">Payment refunded</h2>
          <p className="text-sm text-slate-700">
            This order could no longer take a payment (it expired, was cancelled or was already
            paid), so the money was sent straight back.
          </p>
          <ButtonLink to="/orders">Back to my orders</ButtonLink>
        </div>
      );
    default:
      return (
        <div className="space-y-3" role="status">
          <h2 className="text-lg font-semibold text-rose-800">Payment failed</h2>
          <p className="text-sm text-slate-700">
            Nothing was charged. The item stays reserved for you
            {expiresAt ? ` until ${formatDateTime(expiresAt)}` : ''}, so you can try again.
          </p>
          <ButtonLink to="/orders">Try again from my orders</ButtonLink>
        </div>
      );
  }
}

/**
 * The mock provider's hosted checkout page. With a real provider this page does
 * not exist: the provider's own checkout opens instead. Like it, the page never
 * marks anything paid itself; it hands the provider's signed result to the API,
 * which verifies the signature.
 */
export function MockCheckoutPage() {
  const { providerPaymentId = '' } = useParams();
  const { api } = useAuth();
  const queryClient = useQueryClient();

  const checkout = useQuery({
    queryKey: ['mock-checkout', providerPaymentId],
    queryFn: () => api.mockCheckout(providerPaymentId),
    enabled: providerPaymentId !== '',
  });

  const complete = useMutation({
    mutationFn: async (outcome: 'success' | 'failure') => {
      const { result } = await api.completeMockCheckout(providerPaymentId, outcome);
      return api.submitCheckoutResult(result);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['orders'] }),
  });

  useDocumentTitle('Checkout');

  if (checkout.isPending) {
    return (
      <Page width="narrow">
        <PanelsSkeleton label="Opening checkout…" count={1} />
      </Page>
    );
  }
  if (checkout.isError) {
    return (
      <EmptyState
        title="Checkout not found"
        action={<ButtonLink to="/orders">Back to my orders</ButtonLink>}
      >
        This payment does not exist or is not yours.
      </EmptyState>
    );
  }

  const p = checkout.data.payment;
  const finished = p.status !== 'created' && p.status !== 'failed';

  return (
    <Page width="narrow">
      <p
        role="note"
        className="rounded-xl border-2 border-dashed border-amber-400 bg-amber-50 px-4 py-3 text-center text-sm font-bold tracking-wide text-amber-900"
      >
        TEST PAYMENT - no real money
      </p>
      <Card>
        <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Mock checkout
        </p>
        <h1 className="mt-1 text-lg font-semibold text-slate-900">{p.listingTitle}</h1>
        <p className="mt-4 text-3xl font-bold text-slate-900">{formatPrice(p.amountPaise)}</p>
        <p className="mt-1 text-sm text-slate-600">
          Held in escrow until you confirm the handover.
        </p>

        <div className="mt-6">
          {complete.data ? (
            <Outcome applied={complete.data} expiresAt={p.orderExpiresAt} />
          ) : finished ? (
            <p className="text-sm text-slate-700" role="status">
              This payment has already been completed.{' '}
              <TextLink to="/orders">Back to my orders</TextLink>
            </p>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                className="flex-1"
                disabled={complete.isPending}
                onClick={() => complete.mutate('success')}
              >
                {complete.isPending ? 'Processing…' : 'Pay (test)'}
              </Button>
              <Button
                className="flex-1"
                variant="secondary"
                disabled={complete.isPending}
                onClick={() => complete.mutate('failure')}
              >
                Simulate failure
              </Button>
            </div>
          )}
        </div>
        <div className="mt-4 empty:hidden">
          <FormError>
            {complete.error
              ? paymentErrorMessage(complete.error instanceof ApiError ? complete.error.code : '')
              : null}
          </FormError>
        </div>
      </Card>
    </Page>
  );
}
