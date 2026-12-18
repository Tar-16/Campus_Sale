import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { OrderActions } from '../components/OrderActions';
import { CoverImage } from '../components/ListingCard';
import { RowsSkeleton } from '../components/skeletons';
import {
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Page,
  PageHeader,
} from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatPrice } from '../lib/listings';
import { ORDER_STATUS, type Order, type OrderTab, nextStep } from '../lib/orders';

const TABS: { id: OrderTab; label: string }[] = [
  { id: 'buying', label: 'Buying' },
  { id: 'selling', label: 'Selling' },
];

/** What the link to the order's own page is for, at this stage of the order. */
function orderPageLabel(order: Order): string {
  if (order.status === 'disputed') return 'View dispute';
  if (order.status === 'paid_held') {
    return order.viewerRole === 'buyer' ? 'Handover code' : 'Enter handover code';
  }
  return 'View order';
}

function OrderCard({ order }: { order: Order }) {
  const status = ORDER_STATUS[order.status];
  const other = order.viewerRole === 'buyer' ? order.seller : order.buyer;

  return (
    <li>
      <Card padding="sm" className="flex gap-4">
        <Link
          to={`/listings/${order.listing.id}`}
          className="size-20 shrink-0 overflow-hidden rounded-xl bg-slate-100"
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
          <p className="text-sm text-slate-700">{nextStep(order)}</p>
          <OrderActions order={order}>
            <ButtonLink
              to={`/orders/${order.id}`}
              variant={order.status === 'paid_held' ? 'primary' : 'secondary'}
            >
              {orderPageLabel(order)}
            </ButtonLink>
          </OrderActions>
        </div>
      </Card>
    </li>
  );
}

export function MyOrdersPage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab: OrderTab = params.get('tab') === 'selling' ? 'selling' : 'buying';

  const orders = useQuery({ queryKey: ['orders', tab], queryFn: () => api.orders(tab) });

  return (
    <Page>
      <PageHeader title="My orders" />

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
          <RowsSkeleton label="Loading orders…" />
        ) : orders.isError ? (
          <ErrorState title="Could not load your orders" onRetry={orders.refetch} />
        ) : orders.data.items.length === 0 ? (
          <EmptyState
            title={tab === 'buying' ? 'Nothing bought yet' : 'Nothing sold yet'}
            action={tab === 'buying' ? <ButtonLink to="/">Browse listings</ButtonLink> : undefined}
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
    </Page>
  );
}
