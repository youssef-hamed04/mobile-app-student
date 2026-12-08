import type { UseQueryResult } from '@tanstack/react-query';

import { networkError } from './errors';

type LoadState = Pick<UseQueryResult, 'isError' | 'error' | 'isPending' | 'isPaused'>;

/**
 * Why a query has nothing to show, or null when it does or is still loading.
 *
 * Use this instead of `query.isError`. Offline, the first attempt fails and the
 * retry is paused until the connection returns. The query is then neither
 * loading nor failed, and a screen that checked only those two told a student
 * with courses that they had none.
 */
export function loadError(query: LoadState): unknown {
  if (query.isError) return query.error;
  if (query.isPending && query.isPaused) return networkError('offline');
  return null;
}
