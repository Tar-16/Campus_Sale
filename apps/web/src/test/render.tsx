import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { vi } from 'vitest';
import { ApiClient, type PublicUser } from '../lib/api';
import { AuthProvider } from '../lib/auth';
import { createQueryClient } from '../lib/queryClient';
import { Toaster } from '../components/Toaster';
import type { Category, Listing, ListingSummary } from '../lib/listings';

export const testUser: PublicUser = {
  id: 'u1',
  email: 'asha@college.edu',
  name: 'Asha Rao',
  role: 'STUDENT',
};

export const CATEGORIES: Category[] = [
  { slug: 'books', name: 'Books' },
  { slug: 'cycles', name: 'Cycles' },
];

/**
 * An ApiClient whose network is stubbed and whose session is already established.
 *
 * `refresh` resolves with the signed-in user so AuthProvider settles on
 * "signedIn" without any HTTP, which is what every listing page assumes.
 */
export function stubApi(): ApiClient {
  const api = new ApiClient({ baseUrl: 'http://api.test', fetchImpl: vi.fn() });
  vi.spyOn(api, 'refresh').mockImplementation(async () => {
    // Emitting the session is what AuthProvider subscribes to.
    (api as unknown as { emitSession: (u: PublicUser) => void }).emitSession(testUser);
    return 'tok';
  });
  vi.spyOn(api, 'config').mockResolvedValue({ demoMode: false });
  vi.spyOn(api, 'categories').mockResolvedValue({ categories: CATEGORIES });
  vi.spyOn(api, 'wishlist').mockResolvedValue({ items: [] });
  return api;
}

export function summary(overrides: Partial<ListingSummary> = {}): ListingSummary {
  return {
    id: 'l1',
    title: 'Hero Sprint Pro cycle',
    description: 'Two years old, new tyres.',
    pricePaise: 420000,
    condition: 'GOOD',
    location: 'Hostel 5',
    sellBy: null,
    cashEnabled: false,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    seller: { id: 'u2', name: 'Rohan Mehta', rating: { average: null, count: 0 } },
    category: { slug: 'cycles', name: 'Cycles' },
    coverImageUrl: null,
    imageCount: 0,
    ...overrides,
  };
}

const NO_RATING = { average: null, count: 0 };

/** A listing; `seller` may leave out the rating (it defaults to no reviews). */
export function listing(
  overrides: Partial<Omit<Listing, 'seller'>> & {
    seller?: { id: string; name: string; rating?: Listing['seller']['rating'] };
  } = {},
): Listing {
  const { seller: s, category, ...rest } = overrides;
  const seller = s ? { rating: NO_RATING, ...s } : undefined;
  return {
    id: 'l1',
    title: 'Hero Sprint Pro cycle',
    description: 'Two years old, new tyres.',
    pricePaise: 420000,
    condition: 'GOOD',
    location: 'Hostel 5',
    sellBy: null,
    cashEnabled: false,
    status: 'ACTIVE',
    hidden: false,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    seller: seller ?? { id: 'u2', name: 'Rohan Mehta', rating: NO_RATING },
    category: category ?? { slug: 'cycles', name: 'Cycles' },
    images: [],
    ...rest,
  };
}

/** Renders a page inside the providers it needs, at a given route. */
export function renderPage(
  element: ReactNode,
  options: { api: ApiClient; path?: string; route?: string } = { api: stubApi() },
) {
  const { api, path = '*', route = '/' } = options;
  // The app's own client, without a cache that outlives the test.
  const queryClient = createQueryClient({ gcTime: 0, staleTime: 0 });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider api={api}>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path={path} element={element} />
          </Routes>
        </MemoryRouter>
        <Toaster />
      </AuthProvider>
    </QueryClientProvider>,
  );
}
