import type { ReactNode } from 'react';
import { Pinned } from './Pinned';
import { Card } from './ui';

// Placeholders shaped like the content that replaces them, so a page does not
// jump when its data arrives. Only the label reaches assistive technology.

function Bar({ className }: { className: string }) {
  return <div className={`bg-photo ${className}`} />;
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

/** Cards at least 320px wide, as many to a row as fit; one on a phone. */
export const listingGridClass =
  'grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-x-8 gap-y-10';

const times = (n: number) => Array.from({ length: n }, (_, i) => i);

/** The browse grid. */
export function ListingGridSkeleton({ label, count = 6 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <div className={listingGridClass}>
        {times(count).map((i) => (
          <Pinned key={i} index={i} className="space-y-3 p-3.5 pb-5">
            <Bar className="aspect-4/3" />
            <Bar className="h-6 w-3/4" />
            <Bar className="h-3 w-full" />
            <Bar className="h-5 w-1/2" />
          </Pinned>
        ))}
      </div>
    </Skeleton>
  );
}

/** Rows with a thumbnail: orders, my listings, saved items. */
export function RowsSkeleton({ label, count = 3 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <div className="space-y-7">
        {times(count).map((i) => (
          <Pinned key={i} index={i} shape="row" className="flex gap-4 p-4">
            <Bar className="size-20 shrink-0 sm:size-24" />
            <div className="flex-1 space-y-3 py-1">
              <Bar className="h-4 w-2/3" />
              <Bar className="h-3 w-1/2" />
              <Bar className="h-3 w-1/3" />
            </div>
          </Pinned>
        ))}
      </div>
    </Skeleton>
  );
}

/** Plain two-line rows in one panel: conversations, ledger entries. */
export function LinesSkeleton({ label, count = 4 }: { label: string; count?: number }) {
  return (
    <Skeleton label={label}>
      <Pinned shape="row" className="divide-y-2 divide-dashed divide-rule">
        {times(count).map((i) => (
          <div key={i} className="space-y-2.5 px-4 py-4">
            <Bar className="h-3.5 w-1/2" />
            <Bar className="h-3 w-3/4" />
          </div>
        ))}
      </Pinned>
    </Skeleton>
  );
}

/** A listing's own page: photo beside the details. */
export function ListingDetailSkeleton({ label }: { label: string }) {
  return (
    <Skeleton label={label}>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Bar className="aspect-4/3" />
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
