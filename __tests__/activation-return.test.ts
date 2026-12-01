import { QueryClient } from '@tanstack/react-query';

import { qk } from '@/api/query-keys';
import { refreshActivationReturn } from '@/features/enrollment/activation-return';

it('refreshes fresh entitlement caches on the portal return, leaving playback and attachment grants alone', () => {
  const client = new QueryClient();
  const keys = [
    qk.home.feed(),
    qk.courses.detail('c'),
    qk.lessons.detail('l'),
    qk.library.mine({}),
  ];
  const tickets = [qk.playback.ticket('v'), qk.attachments.ticket('a')];
  for (const key of [...keys, ...tickets]) client.setQueryData(key, {});
  refreshActivationReturn(client, 'eduplatform://course/c');
  expect(keys.every((key) => !client.getQueryState(key)?.isInvalidated)).toBe(true);
  refreshActivationReturn(client, 'eduplatform://');
  expect(keys.every((key) => client.getQueryState(key)?.isInvalidated)).toBe(true);
  expect(tickets.every((key) => !client.getQueryState(key)?.isInvalidated)).toBe(
    true
  );
  client.clear();
});
