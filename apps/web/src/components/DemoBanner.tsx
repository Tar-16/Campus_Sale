import { useDemoMode } from '../lib/useDemoMode';

/** Above every page of a public demo. */
export function DemoBanner() {
  if (!useDemoMode()) return null;
  return (
    <p
      role="note"
      className="bg-note px-4 py-1 text-center text-[13px] leading-normal font-semibold text-ink"
    >
      Demo · test payments only · data resets
    </p>
  );
}
