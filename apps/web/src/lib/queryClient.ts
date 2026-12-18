import {
  MutationCache,
  QueryCache,
  QueryClient,
  type QueryClientConfig,
} from '@tanstack/react-query';
import { showErrorToast } from './toast';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Shown as a toast if the action fails. Leave out when the page shows the error itself. */
      errorToast?: string;
    };
    queryMeta: {
      /** A poll nobody is waiting for: fail quietly. */
      quiet?: boolean;
    };
  }
}

export function createQueryClient(
  queries: NonNullable<QueryClientConfig['defaultOptions']>['queries'] = {},
) {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The API client already retries once after refreshing the token, so a
        // second layer of retries would only slow real failures down.
        retry: false,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        ...queries,
      },
    },
    mutationCache: new MutationCache({
      onError: (_error, _variables, _result, mutation) => {
        if (mutation.meta?.errorToast) showErrorToast(mutation.meta.errorToast);
      },
    }),
    queryCache: new QueryCache({
      onError: (_error, query) => {
        // A first load that fails has a page to say so. A refresh that fails
        // leaves old data on screen, which would otherwise look current.
        if (query.state.data !== undefined && !query.meta?.quiet) {
          showErrorToast('Could not refresh. You may be seeing older information.');
        }
      },
    }),
  });
}
