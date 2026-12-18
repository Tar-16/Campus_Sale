import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { Button, Card, EmptyState, FormError, Loading } from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import { type AppliedPayment, paymentErrorMessage } from '../lib/payments';

const linkClass =
  'inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600';

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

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
          <Link to={`/orders/${orderId}`} className={linkClass}>
            Go to the order
          </Link>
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
          <Link to="/orders" className={linkClass}>
            Back to my orders
          </Link>
        </div>
      );
    default:
      return (
        <div className="space-y-3" role="status">
          <h2 className="text-lg font-semibold text-rose-800">Payment failed</h2>
          <p className="text-sm text-slate-700">
            Nothing was charged. The item stays reserved for you
            {expiresAt ? ` until ${formatTime(expiresAt)}` : ''}, so you can try again.
          </p>
          <Link to="/orders" className={linkClass}>
            Try again from my orders
          </Link>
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

  if (checkout.isPending) return <Loading label="Opening checkout…" />;
  if (checkout.isError) {
    return (
      <EmptyState
        title="Checkout not found"
        action={
          <Link to="/orders" className={linkClass}>
            Back to my orders
          </Link>
        }
      >
        This payment does not exist or is not yours.
      </EmptyState>
    );
  }

  const p = checkout.data.payment;
  const finished = p.status !== 'created' && p.status !== 'failed';

  return (
    <div className="mx-auto max-w-md space-y-4">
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
              <Link to="/orders" className="font-semibold text-brand-700 underline">
                Back to my orders
              </Link>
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
        <div className="mt-4">
          <FormError>
            {complete.error
              ? paymentErrorMessage(complete.error instanceof ApiError ? complete.error.code : '')
              : null}
          </FormError>
        </div>
      </Card>
    </div>
  );
}
