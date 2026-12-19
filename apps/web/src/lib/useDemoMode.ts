import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth';

/**
 * Whether the API runs as a public demo. False until it says so. A sleeping API
 * can fail the first requests while it starts, so this one keeps asking.
 */
export function useDemoMode(): boolean {
  const { api } = useAuth();
  const config = useQuery({
    queryKey: ['config'],
    queryFn: async () => {
      const { demoMode } = await api.config();
      // A host's "starting up" page is not an answer.
      if (typeof demoMode !== 'boolean') throw new Error('not the API');
      return { demoMode };
    },
    staleTime: Infinity,
    retry: 10,
    retryDelay: 5_000,
    meta: { quiet: true },
  });
  return config.data?.demoMode ?? false;
}
