import { describe, expect, it } from 'vitest';
import { order } from '../test/orders';
import { ORDER_STATUS, type OrderStatus, nextStep, orderProgress } from './orders';

const escrow = (status: OrderStatus) => order({ status, paymentMode: 'ESCROW' });
const steps = (o: Parameters<typeof orderProgress>[0]) =>
  orderProgress(o).map((s) => `${s.label}: ${s.state}`);

describe('orderProgress', () => {
  it('follows an escrow order from payment to payout', () => {
    expect(steps(escrow('pending_payment'))).toEqual([
      'Payment due: current',
      'Held in escrow: todo',
      'Handed over: todo',
      'Released: todo',
    ]);
    expect(steps(escrow('paid_held'))).toEqual([
      'Paid: done',
      'Held in escrow: current',
      'Handed over: todo',
      'Released: todo',
    ]);
    expect(steps(escrow('completed'))).toEqual([
      'Paid: done',
      'Held in escrow: done',
      'Handed over: done',
      'Released: done',
    ]);
  });

  it('shows where an order left that path', () => {
    expect(steps(escrow('disputed'))).toContain('Disputed: current');
    expect(steps(escrow('refunded')).at(-1)).toBe('Refunded: ended');
    expect(steps(escrow('expired')).at(-1)).toBe('Expired: ended');
    expect(steps(escrow('cancelled')).at(-1)).toBe('Cancelled: ended');
  });

  it('never mentions escrow for a cash order', () => {
    for (const status of ['reserved', 'completed', 'cancelled', 'no_show'] as const) {
      expect(steps(order({ status, paymentMode: 'CASH' })).join()).not.toMatch(/escrow|released/i);
    }
  });
});

describe('nextStep', () => {
  it('does not address an admin as a side of the order', () => {
    for (const status of Object.keys(ORDER_STATUS) as OrderStatus[]) {
      const o = order({ status, paymentMode: 'ESCROW', viewerRole: 'admin' });
      expect(nextStep(o), status).not.toMatch(/\byou\b|\byour\b/i);
    }
  });
});
