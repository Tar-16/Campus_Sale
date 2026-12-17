import type { ListingCondition, ListingStatus } from '../generated/prisma/enums.js';
import type { StorageProvider } from '../storage/provider.js';
import type { SearchRow } from './search.js';

/**
 * A listing as the API returns it.
 *
 * Images are URLs, never storage keys: the key is an internal detail of the
 * StorageProvider and would become a lie the moment storage moves.
 */
export interface PublicListing {
  id: string;
  title: string;
  description: string;
  pricePaise: number;
  condition: ListingCondition;
  location: string;
  /** Calendar day as YYYY-MM-DD, or null. */
  sellBy: string | null;
  cashEnabled: boolean;
  status: ListingStatus;
  createdAt: string;
  seller: { id: string; name: string };
  category: { slug: string; name: string };
  images: { id: string; url: string; position: number }[];
}

/** Listing shape for list/search results: a cover image instead of all of them. */
export interface PublicListingSummary {
  id: string;
  title: string;
  description: string;
  pricePaise: number;
  condition: ListingCondition;
  location: string;
  sellBy: string | null;
  cashEnabled: boolean;
  createdAt: string;
  seller: { id: string; name: string };
  category: { slug: string; name: string };
  coverImageUrl: string | null;
  imageCount: number;
}

/** A DATE column comes back as a Date at UTC midnight; only the day is meaningful. */
const toDay = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

interface ListingWithRelations {
  id: string;
  title: string;
  description: string;
  pricePaise: number;
  condition: ListingCondition;
  location: string;
  sellBy: Date | null;
  cashEnabled: boolean;
  status: ListingStatus;
  createdAt: Date;
  seller: { id: string; name: string };
  category: { slug: string; name: string };
  images: { id: string; storageKey: string; position: number }[];
}

export function toPublicListing(
  listing: ListingWithRelations,
  storage: StorageProvider,
): PublicListing {
  return {
    id: listing.id,
    title: listing.title,
    description: listing.description,
    pricePaise: listing.pricePaise,
    condition: listing.condition,
    location: listing.location,
    sellBy: toDay(listing.sellBy),
    cashEnabled: listing.cashEnabled,
    status: listing.status,
    createdAt: listing.createdAt.toISOString(),
    seller: { id: listing.seller.id, name: listing.seller.name },
    category: { slug: listing.category.slug, name: listing.category.name },
    images: listing.images
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((i) => ({ id: i.id, url: storage.publicUrl(i.storageKey), position: i.position })),
  };
}

export function toPublicSummary(row: SearchRow, storage: StorageProvider): PublicListingSummary {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    pricePaise: row.pricePaise,
    condition: row.condition,
    location: row.location,
    sellBy: toDay(row.sellBy),
    cashEnabled: row.cashEnabled,
    createdAt: row.createdAt.toISOString(),
    seller: { id: row.sellerId, name: row.sellerName },
    category: { slug: row.categorySlug, name: row.categoryName },
    coverImageUrl: row.coverImageKey ? storage.publicUrl(row.coverImageKey) : null,
    imageCount: row.imageCount,
  };
}
