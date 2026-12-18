import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { OrderActions } from '../components/OrderActions';
import { RowThumbnail } from '../components/ListingCard';
import { Pinned } from '../components/Pinned';
import { RowsSkeleton } from '../components/skeletons';
import { Badge, ButtonLink, EmptyState, ErrorState, Page, PageHeader } from '../components/ui';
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

function OrderCard({ order, index }: { order: Order; index: number }) {
  const status = ORDER_STATUS[order.status];
  const other = order.viewerRole === 'buyer' ? order.seller : order.buyer;

  return (
    <li>
      <Pinned index={index} shape="row" className="flex gap-4 p-4 max-sm:flex-col">
        <RowThumbnail to={`/listings/${order.listing.id}`} url={order.listing.coverImageUrl} />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="min-w-0">
              <h2 className="condensed text-2xl leading-[1.05] wrap-anywhere">
                <Link
                  to={`/listings/${order.listing.id}`}
                  className="underline-offset-4 hover:underline"
                >
                  {order.listing.title}
                </Link>
              </h2>
              <p className="mt-1 text-sm text-muted">
                {formatPrice(order.amountPaise)} ·{' '}
                {order.paymentMode === 'CASH' ? 'Cash in person' : 'Escrow'} ·{' '}
                {order.viewerRole === 'buyer' ? 'Seller' : 'Buyer'}: {other.name}
              </p>
            </div>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          <p className="text-[15px]">{nextStep(order)}</p>
          <OrderActions order={order}>
            <ButtonLink
              to={`/orders/${order.id}`}
              variant={order.status === 'paid_held' ? 'primary' : 'secondary'}
            >
              {orderPageLabel(order)}
            </ButtonLink>
          </OrderActions>
        </div>
      </Pinned>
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

      <div role="tablist" aria-label="Orders" className="flex max-w-sm border-2 border-ink bg-card">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="orders-panel"
            onClick={() => setParams({ tab: t.id })}
            className={`condensed min-h-11 flex-1 cursor-pointer text-lg tracking-[0.06em] ${
              tab === t.id ? 'bg-ink text-paper' : 'text-ink hover:bg-paper'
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
          <ul className="space-y-7">
            {orders.data.items.map((o, index) => (
              <OrderCard key={o.id} order={o} index={index} />
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
