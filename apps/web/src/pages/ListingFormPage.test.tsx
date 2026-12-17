import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient, type ListingInput } from '../lib/api';
import { listing, renderPage, stubApi, testUser } from '../test/render';
import { ListingFormPage } from './ListingFormPage';

let api: ApiClient;

beforeEach(() => {
  api = stubApi();
});

const renderCreate = () =>
  renderPage(<ListingFormPage mode="create" />, {
    api,
    route: '/listings/new',
    path: '/listings/new',
  });

const renderEdit = () =>
  renderPage(<ListingFormPage mode="edit" />, {
    api,
    route: '/listings/l1/edit',
    path: '/listings/:id/edit',
  });

/** Fills every required field with something valid. */
async function fillValid(u: ReturnType<typeof userEvent.setup>) {
  await u.type(screen.getByLabelText(/^title$/i), 'Study lamp');
  await u.type(screen.getByLabelText(/^description$/i), 'Philips clip-on lamp, barely used.');
  await u.type(screen.getByLabelText(/price/i), '450');
  await u.type(screen.getByLabelText(/where can you meet/i), 'Hostel 9');
}

describe('ListingFormPage (create)', () => {
  it('sends what the seller typed, with the price in paise', async () => {
    const u = userEvent.setup();
    const create = vi.fn().mockResolvedValue({ listing: listing({ id: 'new1' }) });
    vi.spyOn(api, 'createListing').mockImplementation(
      create as unknown as ApiClient['createListing'],
    );

    renderCreate();
    await screen.findByRole('option', { name: 'Books' });
    await fillValid(u);
    await u.selectOptions(screen.getByLabelText(/category/i), 'books');
    await u.selectOptions(screen.getByLabelText(/condition/i), 'LIKE_NEW');
    await u.click(screen.getByRole('button', { name: /publish listing/i }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0] as ListingInput).toMatchObject({
      title: 'Study lamp',
      pricePaise: 45000,
      categorySlug: 'books',
      condition: 'LIKE_NEW',
      location: 'Hostel 9',
      cashEnabled: false,
    });
  });

  it('hides the cash disclaimer until cash is switched on', async () => {
    const u = userEvent.setup();
    renderCreate();
    expect(screen.queryByText(/does not hold or mediate cash/i)).toBeNull();
    await u.click(screen.getByRole('checkbox', { name: /allow buyers to pay cash/i }));
    expect(screen.getByText(/does not hold or mediate cash/i)).toBeTruthy();
  });

  it('will not submit a cash listing until the disclaimer is accepted', async () => {
    const u = userEvent.setup();
    const create = vi.fn().mockResolvedValue({ listing: listing() });
    vi.spyOn(api, 'createListing').mockImplementation(
      create as unknown as ApiClient['createListing'],
    );

    renderCreate();
    await screen.findByRole('option', { name: 'Books' });
    await fillValid(u);
    await u.click(screen.getByRole('checkbox', { name: /allow buyers to pay cash/i }));

    const submit = screen.getByRole('button', { name: /publish listing/i });
    expect(submit.hasAttribute('disabled')).toBe(true);

    await u.click(screen.getByRole('checkbox', { name: /does not hold or mediate cash/i }));
    expect(submit.hasAttribute('disabled')).toBe(false);

    await u.click(submit);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0] as ListingInput).toMatchObject({
      cashEnabled: true,
      acceptCashDisclaimer: true,
    });
  });

  it('clears the acceptance when cash is switched off again', async () => {
    const u = userEvent.setup();
    renderCreate();
    const cash = screen.getByRole('checkbox', { name: /allow buyers to pay cash/i });
    await u.click(cash);
    await u.click(screen.getByRole('checkbox', { name: /does not hold or mediate cash/i }));
    await u.click(cash);
    await u.click(cash);
    // Switched off and on again: the disclaimer is unticked, so it must be
    // accepted afresh rather than carried over.
    expect(
      (screen.getByRole('checkbox', { name: /does not hold or mediate cash/i }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  it('uploads the chosen photos once the listing exists', async () => {
    const u = userEvent.setup();
    vi.spyOn(api, 'createListing').mockResolvedValue({ listing: listing({ id: 'new1' }) });
    const upload = vi.fn().mockResolvedValue({ images: [] });
    vi.spyOn(api, 'uploadListingImages').mockImplementation(
      upload as unknown as ApiClient['uploadListingImages'],
    );

    renderCreate();
    await screen.findByRole('option', { name: 'Books' });
    await fillValid(u);

    const file = new File(['x'], 'cycle.png', { type: 'image/png' });
    await u.upload(screen.getByLabelText(/add photos/i), file);
    expect(screen.getByText('cycle.png')).toBeTruthy();

    await u.click(screen.getByRole('button', { name: /publish listing/i }));
    await waitFor(() => expect(upload).toHaveBeenCalledWith('new1', [file]));
  });

  it('refuses more than five photos before contacting the server', async () => {
    const u = userEvent.setup();
    const upload = vi.fn();
    vi.spyOn(api, 'uploadListingImages').mockImplementation(
      upload as unknown as ApiClient['uploadListingImages'],
    );
    renderCreate();

    const files = Array.from(
      { length: 6 },
      (_, i) => new File(['x'], `p${i}.png`, { type: 'image/png' }),
    );
    await u.upload(screen.getByLabelText(/add photos/i), files);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it('shows the API’s validation message rather than a generic one', async () => {
    const u = userEvent.setup();
    vi.spyOn(api, 'createListing').mockRejectedValue(
      new ApiError(400, 'invalid_request', { issues: ['Too small: expected string to have >=10'] }),
    );
    renderCreate();
    await screen.findByRole('option', { name: 'Books' });
    await fillValid(u);
    await u.click(screen.getByRole('button', { name: /publish listing/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/expected string to have >=10/i);
  });
});

describe('ListingFormPage (edit)', () => {
  it('starts from the listing’s current values', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({
        seller: { id: testUser.id, name: testUser.name },
        title: 'Reading lamp',
        pricePaise: 45000,
        location: 'Hostel 9',
      }),
    });
    renderEdit();
    await waitFor(() =>
      expect((screen.getByLabelText(/^title$/i) as HTMLInputElement).value).toBe('Reading lamp'),
    );
    expect((screen.getByLabelText(/price/i) as HTMLInputElement).value).toBe('450');
    expect((screen.getByLabelText(/where can you meet/i) as HTMLInputElement).value).toBe(
      'Hostel 9',
    );
  });

  it('refuses to edit someone else’s listing', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({ seller: { id: 'someone-else', name: 'Rohan' } }),
    });
    renderEdit();
    expect((await screen.findByRole('alert')).textContent).toMatch(/belongs to someone else/i);
  });

  it('explains why a sold listing cannot be edited', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({ seller: { id: testUser.id, name: testUser.name }, status: 'SOLD' }),
    });
    renderEdit();
    expect(await screen.findByText(/cannot be edited/i)).toBeTruthy();
    expect(screen.queryByLabelText(/^title$/i)).toBeNull();
  });

  it('removes an existing photo', async () => {
    const u = userEvent.setup();
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({
        seller: { id: testUser.id, name: testUser.name },
        images: [{ id: 'img1', url: '/uploads/a.png', position: 0 }],
      }),
    });
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(api, 'deleteListingImage').mockImplementation(
      remove as unknown as ApiClient['deleteListingImage'],
    );

    renderEdit();
    await u.click(await screen.findByRole('button', { name: /remove this photo/i }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('l1', 'img1'));
  });

  it('stops at five photos and says why', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({
        seller: { id: testUser.id, name: testUser.name },
        images: Array.from({ length: 5 }, (_, i) => ({
          id: `img${i}`,
          url: `/uploads/${i}.png`,
          position: i,
        })),
      }),
    });
    renderEdit();
    expect(await screen.findByText(/remove one to add another/i)).toBeTruthy();
    expect((await screen.findByLabelText(/add photos/i)).hasAttribute('disabled')).toBe(true);
  });
});
