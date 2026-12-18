import type { ReactNode } from 'react';
import { Card } from './ui';

// Placeholders shaped like the content that replaces them, so a page does not
// jump when its data arrives. Only the label reaches assistive technology.

function Bar({ className }: { className: string }) {
  return <div className={`rounded-md bg-slate-200 ${className}`} />;
}

function Skeleton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="animate-pulse">
        {children}
      </div>
    </div>
  );
}

const times = (n: number) => Array.from({ length: n }, (_, i) => i);

/** The browse grid. */
export function ListingGridSkeleton({ label, count = 6 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {times(count).map((i) => (
          <Card key={i} padding="none" className="overflow-hidden">
            <div className="aspect-4/3 bg-slate-200" />
            <div className="space-y-3 p-4">
              <Bar className="h-4 w-3/4" />
              <Bar className="h-3 w-full" />
              <Bar className="h-6 w-1/2" />
            </div>
          </Card>
        ))}
      </div>
    </Skeleton>
  );
}

/** Rows with a thumbnail: orders, my listings, saved items. */
export function RowsSkeleton({ label, count = 3 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <div className="space-y-3">
        {times(count).map((i) => (
          <Card key={i} padding="sm" className="flex gap-4">
            <div className="size-20 shrink-0 rounded-xl bg-slate-200" />
            <div className="flex-1 space-y-3 py-1">
              <Bar className="h-4 w-2/3" />
              <Bar className="h-3 w-1/2" />
              <Bar className="h-3 w-1/3" />
            </div>
          </Card>
        ))}
      </div>
    </Skeleton>
  );
}

/** Plain two-line rows in one panel: conversations, ledger entries. */
export function LinesSkeleton({ label, count = 4 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <Card padding="none" className="divide-y divide-slate-100">
        {times(count).map((i) => (
          <div key={i} className="space-y-2.5 px-4 py-4">
            <Bar className="h-3.5 w-1/2" />
            <Bar className="h-3 w-3/4" />
          </div>
        ))}
      </Card>
    </Skeleton>
  );
}

/** A listing's own page: photo beside the details. */
export function ListingDetailSkeleton({ label }: { label: string }) {
  return (
    <Skeleton label={label}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="aspect-4/3 rounded-2xl bg-slate-200" />
        <div className="space-y-4">
          <Bar className="h-5 w-1/3" />
          <Bar className="h-8 w-4/5" />
          <Bar className="h-8 w-1/4" />
          <Bar className="h-20 w-full" />
          <Bar className="h-11 w-1/2" />
        </div>
      </div>
    </Skeleton>
  );
}

/** A heading and panels: one order, a conversation, a form, a profile. */
export function PanelsSkeleton({ label, count = 2 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <div className="space-y-6">
        <div className="space-y-2.5">
          <Bar className="h-7 w-1/2" />
          <Bar className="h-4 w-1/3" />
        </div>
        {times(count).map((i) => (
          <Card key={i} className="space-y-3">
            <Bar className="h-4 w-1/3" />
            <Bar className="h-3 w-full" />
            <Bar className="h-3 w-5/6" />
            <Bar className="h-11 w-36" />
          </Card>
        ))}
      </div>
    </Skeleton>
  );
}
