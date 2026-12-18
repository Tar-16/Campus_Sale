import type { ReactNode } from 'react';
import { type Order, type ProgressStep, orderProgress } from '../lib/orders';
import { LockIcon } from './icons';
import { Card } from './ui';

const BOX: Record<ProgressStep['state'], string> = {
  done: 'bg-ink text-paper',
  current: 'bg-red text-white outline-3 outline-offset-3 outline-red',
  todo: 'border-2 border-edge text-off',
  ended: 'border-2 border-muted text-muted',
};
const LABEL: Record<ProgressStep['state'], string> = {
  done: '',
  current: 'font-extrabold text-red',
  todo: 'text-muted',
  ended: 'text-muted',
};
const SPOKEN: Record<ProgressStep['state'], string> = {
  done: 'Done: ',
  current: 'Now: ',
  todo: 'Still to come: ',
  ended: 'Ended: ',
};
// Written out, because Tailwind only generates classes it can read in the source.
const COLUMNS: Record<number, string> = {
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
};

/**
 * Where an order is between payment and payout, with what happens next below.
 * A row of steps on a wide screen, a column on a phone.
 */
export function OrderProgress({ order, children }: { order: Order; children: ReactNode }) {
  const steps = orderProgress(order);
  return (
    <section aria-label="Order progress">
      <Card className="sm:p-7">
        <ol className={`grid ${COLUMNS[steps.length]}`}>
          {steps.map((step, i) => {
            const last = i === steps.length - 1;
            return (
              <li
                key={step.label}
                aria-current={step.state === 'current' ? 'step' : undefined}
                className="relative flex gap-4 pb-6 last:pb-0 sm:flex-col sm:gap-2 sm:pb-0"
              >
                {last ? null : (
                  <span
                    aria-hidden="true"
                    className={`absolute top-10 bottom-0 left-[18px] border-l-4 sm:top-[18px] sm:right-0 sm:bottom-auto sm:left-10 sm:border-t-4 sm:border-l-0 ${
                      step.state === 'done' ? 'border-ink' : 'border-dashed border-edge'
                    }`}
                  />
                )}
                <span
                  aria-hidden="true"
                  className={`relative grid size-10 shrink-0 place-items-center font-semibold ${BOX[step.state]}`}
                >
                  {step.state === 'done' ? (
                    '✓'
                  ) : step.state === 'current' ? (
                    <LockIcon />
                  ) : step.state === 'ended' ? (
                    '×'
                  ) : (
                    i + 1
                  )}
                </span>
                <span className="sm:pt-1 sm:pr-3">
                  <span
                    className={`condensed block text-xl leading-tight tracking-[0.04em] ${LABEL[step.state]}`}
                  >
                    <span className="sr-only">{SPOKEN[step.state]}</span>
                    {step.label}
                  </span>
                  {step.note ? (
                    <span className="mt-1 block text-[13px] text-muted">{step.note}</span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
        <div className="mt-5.5 space-y-4 border-t-2 border-dashed border-rule pt-4">{children}</div>
      </Card>
    </section>
  );
}
