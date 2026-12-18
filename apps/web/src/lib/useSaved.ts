import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';

/** Whether the user has saved a listing, and a way to change that. */
export function useSaved(listingId: string) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const wishlist = useQuery({ queryKey: ['wishlist'], queryFn: () => api.wishlist() });
  const saved = wishlist.data?.items.some((w) => w.listing.id === listingId) ?? false;

  const toggle = useMutation({
    mutationFn: () => (saved ? api.removeFromWishlist(listingId) : api.addToWishlist(listingId)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['wishlist'] }),
    meta: { errorToast: 'Could not update your saved items. Try again.' },
  });

  return {
    saved,
    busy: toggle.isPending || wishlist.isPending,
    toggle: () => toggle.mutate(),
  };
}
