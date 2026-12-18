import type { Order } from '../lib/orders';

export function order(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o1',
    status: 'reserved',
    paymentMode: 'CASH',
    amountPaise: 420000,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
    disputeDeadlineAt: null,
    buyerConfirmedAt: null,
    sellerConfirmedAt: null,
    listing: {
      id: 'l1',
      title: 'Hero Sprint Pro cycle',
      location: 'Hostel 5',
      categorySlug: 'cycles',
      coverImageUrl: null,
    },
    buyer: { id: 'u1', name: 'Asha Rao' },
    seller: { id: 'u2', name: 'Rohan Mehta' },
    viewerRole: 'buyer',
    allowedEvents: ['confirm_meetup', 'cancel'],
    ...overrides,
  };
}
