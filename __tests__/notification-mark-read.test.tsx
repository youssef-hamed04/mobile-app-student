import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as React from 'react';

jest.mock('@/api/client', () => ({
  api: { post: jest.fn(async () => ({ ok: true, updated: 1 })) },
}));

/* eslint-disable import/first */
import { api } from '@/api/client';
import { qk } from '@/api/query-keys';
import { useMarkNotificationRead } from '@/features/notifications/hooks';
/* eslint-enable import/first */

/**
 * Regression: tapping an alert never marked it read. The Alerts tab caches the
 * unread count and the preferences under the same `notifications` prefix as
 * the lists, and the optimistic update treated every one of them as a paged
 * list. `{ count }` has no `pages`, so onMutate threw and the request was never
 * sent; the badge stayed until "Mark all as read".
 */

const post = jest.mocked(api.post);

const item = (id: string, read = false) => ({
  id,
  kind: 'ANNOUNCEMENT',
  title: 'QA',
  body: 'QA',
  read,
  createdAt: '2026-12-09T20:00:00.000Z',
  route: null,
  imageUrl: null,
});

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // What the cache holds once the tab bar and the Alerts tab have rendered.
  client.setQueryData(qk.notifications.list({ unreadOnly: false }), {
    pages: [{ items: [item('n1'), item('n2')], meta: { page: 1, hasNext: false, total: 2 } }],
    pageParams: [1],
  });
  client.setQueryData(qk.notifications.unread(), { count: 2 });
  client.setQueryData(qk.notifications.preferences(), { announcements: true });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useMarkNotificationRead(), { wrapper });
  return { client, hook };
}

beforeEach(() => post.mockClear());

it('sends the read request when other notification queries are cached', async () => {
  const { hook } = setup();

  await act(async () => {
    hook.result.current.mutate('n1');
  });

  await waitFor(() => expect(post).toHaveBeenCalledWith('/notifications/n1/read'));
  expect(hook.result.current.isError).toBe(false);
});

it('marks the row read and lowers the badge at once', async () => {
  const { client, hook } = setup();

  await act(async () => {
    hook.result.current.mutate('n1');
  });

  const list = client.getQueryData<{ pages: { items: { id: string; read: boolean }[] }[] }>(
    qk.notifications.list({ unreadOnly: false })
  );
  expect(list?.pages[0]?.items.map((n) => [n.id, n.read])).toEqual([
    ['n1', true],
    ['n2', false],
  ]);
  // The count is invalidated after the request, so read it before that lands.
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(client.getQueryData(qk.notifications.preferences())).toEqual({ announcements: true });
});

it('restores the list when the request fails', async () => {
  post.mockRejectedValueOnce(new Error('offline'));
  const { client, hook } = setup();

  await act(async () => {
    hook.result.current.mutate('n1');
  });

  await waitFor(() => expect(hook.result.current.isError).toBe(true));
  const list = client.getQueryData<{ pages: { items: { id: string; read: boolean }[] }[] }>(
    qk.notifications.list({ unreadOnly: false })
  );
  expect(list?.pages[0]?.items[0]?.read).toBe(false);
});
