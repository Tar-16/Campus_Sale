import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, Field, FormError, Loading, Select, TextArea } from '../components/ui';
import { ApiError, type ListingInput } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  CONDITION_LABELS,
  formatPrice,
  rupeesToPaise,
  type Listing,
  type ListingCondition,
} from '../lib/listings';

const MAX_IMAGES = 5;

/** Human wording for the codes this form can provoke. */
function message(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Something went wrong. Please try again.';
  switch (err.code) {
    case 'invalid_request':
      return Array.isArray(err.body['issues']) && err.body['issues'].length
        ? (err.body['issues'] as string[]).join(' ')
        : 'Check the details and try again.';
    case 'unknown_category':
      return 'Pick a category from the list.';
    case 'not_listing_owner':
      return 'This listing belongs to someone else.';
    case 'listing_not_editable':
      return 'This listing can no longer be edited.';
    case 'listing_not_found':
      return 'That listing no longer exists.';
    case 'too_many_images':
      return `A listing can have at most ${MAX_IMAGES} photos.`;
    case 'image_too_large':
      return 'That image is too large. Try one under 5 MB.';
    case 'unsupported_image_type':
      return 'Only JPEG, PNG and WebP images are accepted.';
    case 'no_images_uploaded':
      return 'Choose at least one image.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

interface FormState {
  title: string;
  description: string;
  rupees: string;
  categorySlug: string;
  condition: ListingCondition;
  location: string;
  sellBy: string;
  cashEnabled: boolean;
  acceptCashDisclaimer: boolean;
}

const EMPTY: FormState = {
  title: '',
  description: '',
  rupees: '',
  categorySlug: '',
  condition: 'GOOD',
  location: '',
  sellBy: '',
  cashEnabled: false,
  acceptCashDisclaimer: false,
};

const fromListing = (l: Listing): FormState => ({
  title: l.title,
  description: l.description,
  rupees: String(Math.round(l.pricePaise / 100)),
  categorySlug: l.category.slug,
  condition: l.condition,
  location: l.location,
  sellBy: l.sellBy ?? '',
  cashEnabled: l.cashEnabled,
  // Already accepted for this listing; only switching cash ON again asks afresh.
  acceptCashDisclaimer: l.cashEnabled,
});

/**
 * One form for creating and editing, because they differ only in what they start
 * from and where they send the result.
 *
 * Images are handled separately from the text fields: a new listing has no id to
 * attach photos to until it has been created, so creating uploads immediately
 * after the listing is saved, while editing uploads straight away.
 */
export function ListingFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id = '' } = useParams();
  const { api, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Only the seller's own edits are state; everything else is derived from the
  // loaded listing. Syncing fetched data into state with an effect would mean an
  // extra render and a window where the form shows EMPTY over real data.
  const [edits, setEdits] = useState<FormState | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.categories(),
    staleTime: 60 * 60 * 1000,
  });

  const existing = useQuery({
    queryKey: ['listing', id],
    queryFn: () => api.listing(id),
    enabled: mode === 'edit' && id !== '',
  });

  // Moving from one edit page to another must not carry the previous listing's
  // half-finished edits across.
  const [editedId, setEditedId] = useState(id);
  if (editedId !== id) {
    setEditedId(id);
    setEdits(null);
  }

  const base = existing.data ? fromListing(existing.data.listing) : EMPTY;
  const draft = edits ?? base;
  // A new listing starts on the first category rather than on a blank option
  // that the API would reject.
  const form: FormState = {
    ...draft,
    categorySlug: draft.categorySlug || (categories.data?.categories[0]?.slug ?? ''),
  };
  const setForm = (next: FormState) => setEdits(next);

  const images = existing.data?.listing.images ?? [];
  const slotsLeft = MAX_IMAGES - images.length;

  const removeImage = useMutation({
    mutationFn: (imageId: string) => api.deleteListingImage(id, imageId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['listing', id] }),
    onError: (err) => setError(message(err)),
  });

  const save = useMutation({
    mutationFn: async () => {
      const input: ListingInput = {
        title: form.title.trim(),
        description: form.description.trim(),
        pricePaise: rupeesToPaise(form.rupees),
        categorySlug: form.categorySlug,
        condition: form.condition,
        location: form.location.trim(),
        sellBy: form.sellBy || null,
        cashEnabled: form.cashEnabled,
        ...(form.cashEnabled ? { acceptCashDisclaimer: form.acceptCashDisclaimer } : {}),
      };

      const listing =
        mode === 'create'
          ? (await api.createListing(input)).listing
          : (await api.updateListing(id, input)).listing;

      // Photos chosen before the listing existed are uploaded now that it does.
      if (pendingFiles.length > 0) await api.uploadListingImages(listing.id, pendingFiles);
      return listing;
    },
    onSuccess: async (listing) => {
      setPendingFiles([]);
      await queryClient.invalidateQueries({ queryKey: ['listings'] });
      await queryClient.invalidateQueries({ queryKey: ['listing', listing.id] });
      await navigate(`/listings/${listing.id}`);
    },
    onError: (err) => setError(message(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    save.mutate();
  }

  function chooseFiles(files: FileList | null) {
    if (!files) return;
    setError('');
    const limit = mode === 'create' ? MAX_IMAGES : slotsLeft;
    const chosen = [...files];
    if (chosen.length + pendingFiles.length > limit) {
      setError(`You can add ${limit} photo${limit === 1 ? '' : 's'} to this listing.`);
      return;
    }
    setPendingFiles((current) => [...current, ...chosen]);
    if (fileInput.current) fileInput.current.value = '';
  }

  if (mode === 'edit' && existing.isPending) return <Loading label="Loading listing…" />;
  if (mode === 'edit' && existing.isError) {
    return (
      <Card>
        <FormError>{message(existing.error)}</FormError>
        <Link to="/my-listings" className="mt-4 inline-block text-sm font-semibold text-brand-700">
          Back to my listings
        </Link>
      </Card>
    );
  }

  const listing = existing.data?.listing;
  if (mode === 'edit' && listing && listing.seller.id !== user?.id) {
    return (
      <Card>
        <FormError>This listing belongs to someone else.</FormError>
      </Card>
    );
  }
  if (mode === 'edit' && listing && listing.status !== 'ACTIVE') {
    return (
      <Card>
        <h1 className="text-lg font-semibold text-slate-900">This listing cannot be edited</h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Only listings that are still on sale can be changed. This one is{' '}
          {listing.status.toLowerCase()}.
        </p>
        <Link to="/my-listings" className="mt-4 inline-block text-sm font-semibold text-brand-700">
          Back to my listings
        </Link>
      </Card>
    );
  }

  const priceHint = rupeesToPaise(form.rupees);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {mode === 'create' ? 'List something for sale' : 'Edit listing'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Be specific about condition and where you can meet. It sells faster.
        </p>
      </div>

      <Card>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field
            label="Title"
            required
            maxLength={120}
            placeholder="Hero Sprint Pro 26T cycle"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />

          <TextArea
            label="Description"
            required
            rows={5}
            maxLength={4000}
            placeholder="How old is it, what works, what doesn't, why you're selling."
            hint="At least 10 characters. Mention any faults; buyers notice them anyway."
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Price (₹)"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              required
              placeholder="4200"
              hint={priceHint ? `Stored as ${formatPrice(priceHint)}` : 'Whole rupees.'}
              value={form.rupees}
              onChange={(e) => setForm({ ...form, rupees: e.target.value })}
            />
            <Select
              label="Category"
              required
              value={form.categorySlug}
              onChange={(e) => setForm({ ...form, categorySlug: e.target.value })}
            >
              {categories.data?.categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Condition"
              value={form.condition}
              onChange={(e) => setForm({ ...form, condition: e.target.value as ListingCondition })}
            >
              {(Object.entries(CONDITION_LABELS) as [ListingCondition, string][]).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </Select>
            <Field
              label="Sell by (optional)"
              type="date"
              hint="Leaving campus on a date? Say so."
              value={form.sellBy}
              min={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setForm({ ...form, sellBy: e.target.value })}
            />
          </div>

          <Field
            label="Where can you meet?"
            required
            maxLength={120}
            placeholder="Hostel 5, Room 212"
            hint="A hostel, a department or a landmark on campus."
            value={form.location}
            onChange={(e) => setForm({ ...form, location: e.target.value })}
          />

          <fieldset className="rounded-xl border border-slate-200 p-4">
            <legend className="px-1 text-sm font-medium text-slate-700">Cash in person</legend>
            <label className="flex items-start gap-2.5 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={form.cashEnabled}
                onChange={(e) =>
                  setForm({
                    ...form,
                    cashEnabled: e.target.checked,
                    // Switching it off clears the acceptance, so switching it back
                    // on asks again rather than silently reusing an old tick.
                    acceptCashDisclaimer: e.target.checked ? form.acceptCashDisclaimer : false,
                  })
                }
                className="mt-0.5 size-4 rounded border-slate-300 text-brand-600"
              />
              <span>Allow buyers to pay cash when we meet</span>
            </label>
            {form.cashEnabled ? (
              <label className="mt-3 flex items-start gap-2.5 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <input
                  type="checkbox"
                  checked={form.acceptCashDisclaimer}
                  onChange={(e) => setForm({ ...form, acceptCashDisclaimer: e.target.checked })}
                  className="mt-0.5 size-4 rounded border-amber-300 text-brand-600"
                />
                <span>
                  I understand that Campus Sale does not hold or mediate cash payments. If a cash
                  deal goes wrong, the platform cannot refund it or decide a dispute.
                </span>
              </label>
            ) : null}
          </fieldset>

          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">
              Photos{' '}
              <span className="font-normal text-slate-500">
                (up to {MAX_IMAGES}, JPEG, PNG or WebP)
              </span>
            </p>

            {images.length > 0 ? (
              <ul className="mb-3 grid grid-cols-5 gap-2">
                {images.map((image) => (
                  <li key={image.id} className="relative">
                    <img
                      src={image.url}
                      alt=""
                      className="aspect-square w-full rounded-xl object-cover"
                    />
                    <button
                      type="button"
                      aria-label="Remove this photo"
                      disabled={removeImage.isPending}
                      onClick={() => removeImage.mutate(image.id)}
                      className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-white text-sm font-bold text-rose-700 shadow ring-1 ring-slate-200 hover:bg-rose-50"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            {pendingFiles.length > 0 ? (
              <ul className="mb-3 space-y-1.5">
                {pendingFiles.map((file, index) => (
                  <li
                    key={`${file.name}-${index}`}
                    className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm"
                  >
                    <span className="truncate text-slate-700">{file.name}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-0 px-2 py-1 text-xs"
                      onClick={() =>
                        setPendingFiles((current) => current.filter((_, i) => i !== index))
                      }
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}

            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              aria-label="Add photos"
              disabled={mode === 'edit' && slotsLeft <= 0}
              onChange={(e) => chooseFiles(e.target.files)}
              className="block w-full text-sm text-slate-600 file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-slate-100 file:px-4 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
            />
            {mode === 'edit' && slotsLeft <= 0 ? (
              <p className="mt-1.5 text-xs text-slate-500">
                This listing already has {MAX_IMAGES} photos. Remove one to add another.
              </p>
            ) : null}
          </div>

          <FormError>{error}</FormError>

          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={save.isPending || (form.cashEnabled && !form.acceptCashDisclaimer)}
            >
              {save.isPending ? 'Saving…' : mode === 'create' ? 'Publish listing' : 'Save changes'}
            </Button>
            <Link
              to={mode === 'edit' ? `/listings/${id}` : '/'}
              className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </div>
  );
}
