/**
 * Error toasts: for actions that have no form of their own to show a failure
 * in (saving an item, starting a chat) and for background refreshes that fail.
 *
 * A module-level store rather than a context, so the QueryClient can report a
 * failure without being inside the React tree.
 */
export interface Toast {
  id: number;
  message: string;
}

const VISIBLE_MS = 6_000;

let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: readonly Toast[]) {
  toasts = next;
  for (const l of listeners) l();
}

export function dismissToast(id: number) {
  set(toasts.filter((t) => t.id !== id));
}

export function showErrorToast(message: string) {
  // Five queries failing together are one problem, so they are one toast.
  if (toasts.some((t) => t.message === message)) return;
  const id = nextId++;
  set([...toasts, { id, message }]);
  setTimeout(() => dismissToast(id), VISIBLE_MS);
}

export const toastStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => toasts,
};
