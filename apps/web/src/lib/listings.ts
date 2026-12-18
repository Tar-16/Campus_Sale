/** Types and helpers shared by the listing pages. Mirrors the API's shapes. */

import type { Rating } from './trust';

export type ListingCondition = 'NEW' | 'LIKE_NEW' | 'GOOD' | 'FAIR';
export type ListingStatus = 'ACTIVE' | 'RESERVED' | 'SOLD' | 'REMOVED';
export type ListingSort = 'relevance' | 'newest' | 'price_asc' | 'price_desc';

export interface Category {
  slug: string;
  name: string;
}

export interface ListingImage {
  id: string;
  url: string;
  position: number;
}

export interface Listing {
  id: string;
  title: string;
  description: string;
  pricePaise: number;
  condition: ListingCondition;
  location: string;
  sellBy: string | null;
  cashEnabled: boolean;
  status: ListingStatus;
  /** Hidden by a moderator; only its seller and admins ever see it. */
  hidden: boolean;
  createdAt: string;
  seller: { id: string; name: string; rating: Rating };
  category: Category;
  images: ListingImage[];
}

export interface ListingSummary {
  id: string;
  title: string;
  description: string;
  pricePaise: number;
  condition: ListingCondition;
  location: string;
  sellBy: string | null;
  cashEnabled: boolean;
  createdAt: string;
  seller: { id: string; name: string; rating: Rating };
  category: Category;
  coverImageUrl: string | null;
  imageCount: number;
}

export interface SearchFilters {
  q?: string;
  category?: string;
  /** Rupees as typed in the form; converted to paise for the API. */
  minRupees?: string;
  maxRupees?: string;
  conditions?: ListingCondition[];
  cashOnly?: boolean;
  sort?: ListingSort;
}

export const CONDITION_LABELS: Record<ListingCondition, string> = {
  NEW: 'New',
  LIKE_NEW: 'Like new',
  GOOD: 'Good',
  FAIR: 'Fair',
};

export const SORT_LABELS: Record<ListingSort, string> = {
  relevance: 'Best match',
  newest: 'Newest first',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
};

export const STATUS_LABELS: Record<ListingStatus, string> = {
  ACTIVE: 'Listed',
  RESERVED: 'Reserved',
  SOLD: 'Sold',
  REMOVED: 'Withdrawn',
};

/**
 * Money is integer paise everywhere, as it is in the database.
 *
 * Shown without decimals because campus prices are whole rupees; the grouping is
 * Indian (₹1,20,000, not ₹120,000), which is what `en-IN` gives.
 */
export const formatPrice = (paise: number): string =>
  `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** Rupees as typed by a seller -> paise, or undefined when the box is empty. */
export function rupeesToPaise(value: string | undefined): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const rupees = Number(trimmed);
  return Number.isFinite(rupees) ? Math.round(rupees * 100) : undefined;
}

/** "3 Jan", or "3 Jan 2027" when the year is not this one. */
export function formatDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const sameYear = date.getUTCFullYear() === new Date().getUTCFullYear();
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

/** "3 Jan, 2:05 pm": deadlines, where the hour matters. */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "2 days ago" and friends, for listing age. */
export function formatAge(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';

  // Largest unit that the age fills at least once, so an eight-day-old listing
  // reads "8 days ago" rather than "192 hours ago".
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  const format = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' });
  for (const [unit, size] of units) {
    if (seconds >= size) return format.format(-Math.floor(seconds / size), unit);
  }
  return 'just now';
}
