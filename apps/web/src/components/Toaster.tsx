import { useSyncExternalStore } from 'react';
import { dismissToast, toastStore } from '../lib/toast';
import { StickyNote } from './Pinned';

/** Renders the toasts, as sticky notes. The live region is always present, so additions are announced. */
export function Toaster() {
  const toasts = useSyncExternalStore(toastStore.subscribe, toastStore.getSnapshot);
  return (
    <div
      role="region"
      aria-label="Errors"
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-center gap-2 sm:left-auto sm:items-end"
    >
      {toasts.map((t) => (
        <StickyNote
          key={t.id}
          degrees={0.8}
          className="pointer-events-auto flex w-full max-w-sm items-center gap-3 py-2.5 pr-2 pl-4.5 text-[15px]"
        >
          <p className="flex-1">{t.message}</p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismissToast(t.id)}
            className="grid size-11 shrink-0 cursor-pointer place-items-center text-2xl hover:text-red focus-visible:-outline-offset-3"
          >
            ×
          </button>
        </StickyNote>
      ))}
    </div>
  );
}
