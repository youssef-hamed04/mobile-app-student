import type { QueryClient } from '@tanstack/react-query';

import { qk } from '@/api/query-keys';

/** The activation portal returns to the production root with no payload. */
export function refreshActivationReturn(client: QueryClient, url: string | null) {
  if (url !== 'eduplatform://' && url !== 'eduplatform:///') return;
  for (const queryKey of [qk.home.all, qk.courses.all, qk.lessons.all, qk.library.all]) {
    void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}
