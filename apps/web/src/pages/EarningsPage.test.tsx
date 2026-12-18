import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPage, stubApi } from '../test/render';
import { EarningsPage } from './EarningsPage';

afterEach(() => vi.restoreAllMocks());

describe('EarningsPage', () => {
  it('shows released, held and fees from the API, and that payouts are simulated', async () => {
    const api = stubApi();
    vi.spyOn(api, 'earnings').mockResolvedValue({
      releasedPaise: 420000,
      heldPaise: 90000,
      feesPaise: 0,
      payoutsSimulated: true,
      entries: [
        {
          id: 'e1',
          orderId: 'o1',
          listingTitle: 'Hero Sprint Pro cycle',
          amountPaise: 420000,
          createdAt: new Date().toISOString(),
        },
      ],
    });
    renderPage(<EarningsPage />, { api });
    expect(await screen.findByText('₹4,200', { selector: 'p.text-5xl' })).toBeTruthy();
    expect(screen.getByText('₹900')).toBeTruthy();
    expect(screen.getByText(/payouts are simulated/i)).toBeTruthy();
    expect(screen.getByText('+₹4,200')).toBeTruthy();
  });

  it('has an empty state', async () => {
    const api = stubApi();
    vi.spyOn(api, 'earnings').mockResolvedValue({
      releasedPaise: 0,
      heldPaise: 0,
      feesPaise: 0,
      payoutsSimulated: true,
      entries: [],
    });
    renderPage(<EarningsPage />, { api });
    expect(await screen.findByText('No earnings yet')).toBeTruthy();
  });
});
