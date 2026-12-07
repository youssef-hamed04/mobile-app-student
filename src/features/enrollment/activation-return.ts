import type { QueryClient } from '@tanstack/react-query';

import { qk } from '@/api/query-keys';

/** The activation portal returns to the production root with no payload. */
export function isActivationReturn(url: string | null): boolean {
  return url === 'eduplatform://' || url === 'eduplatform:///';
}

export function refreshActivationReturn(client: QueryClient, url: string | null) {
  if (!isActivationReturn(url)) return;
  for (const queryKey of [qk.home.all, qk.courses.all, qk.lessons.all, qk.library.all]) {
    void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}
