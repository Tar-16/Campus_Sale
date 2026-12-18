import type { CSSProperties, ReactNode } from 'react';

// Degrees per position in a list, repeating every six. Fixed rather than
// random, so a card never moves when its page renders again.
const CARD_TILT = [-1.2, 0.8, -0.5, 1.1, -0.9, 0.6];
const TAPE_TILT = [2, -3, 1, -2, 3, -1];
const STICKER_TILT = [4, -3, 3, -4, 2, -2];
/** A full-width row swings further at its ends than a card, so it tilts less. */
const ROW_SCALE = 0.25;

const at = (tilts: number[], index: number) => tilts[index % tilts.length]!;
const tilt = (degrees: number) => ({ '--tilt': `${degrees}deg` }) as CSSProperties;

/** An index card held up by a strip of tape. */
export function Pinned({
  index = 0,
  shape = 'card',
  lifts = false,
  className = '',
  children,
}: {
  /** Position in its list; decides which way it leans. */
  index?: number;
  shape?: 'card' | 'row';
  /** Straighten and lift on hover: for cards that are links. */
  lifts?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <article
      style={tilt(at(CARD_TILT, index) * (shape === 'row' ? ROW_SCALE : 1))}
      className={`tilted relative bg-card shadow-card ${lifts ? 'lifts' : ''} ${className}`}
    >
      <div
        aria-hidden="true"
        style={tilt(at(TAPE_TILT, index))}
        className="tilted pointer-events-none absolute -top-2.5 left-1/2 -ml-[45px] h-5.5 w-[90px] bg-tape"
      />
      {children}
    </article>
  );
}

/** The red price label stuck over a photo's top-right corner. */
export function PriceSticker({ index = 0, children }: { index?: number; children: ReactNode }) {
  return (
    <p
      style={tilt(at(STICKER_TILT, index))}
      className="condensed tilted absolute top-6 right-1 bg-red px-3 py-1.5 text-[26px] leading-none font-extrabold text-white"
    >
      {children}
    </p>
  );
}

/** A yellow sticky note. */
export function StickyNote({
  degrees = 1.5,
  className = '',
  children,
}: {
  degrees?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div style={tilt(degrees)} className={`tilted bg-note text-ink shadow-note ${className}`}>
      {children}
    </div>
  );
}
