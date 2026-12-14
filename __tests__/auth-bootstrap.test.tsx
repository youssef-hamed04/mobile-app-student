import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ApiError } from '@/api/errors';
import { authApi } from '@/features/auth/api';
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider';
import type { User } from '@/types/domain';

jest.mock('@/features/auth/api', () => ({ authApi: { me: jest.fn() } }));
jest.mock('@/api/client', () => ({ onSessionEnded: () => () => undefined }));
jest.mock('@/api/token-store', () => ({
  hydrateTokens: async () => ({ accessToken: 'a', refreshToken: 'r', accessExpiresAt: 0 }),
  flushPendingTokens: async () => false,
}));
jest.mock('@/services/secure-storage', () => ({
  SecureKeys: { userSnapshot: 'snapshot' },
  secureGet: async () => null,
  secureSet: async () => undefined,
}));
jest.mock('@/services/notifications', () => ({ unregisterPushToken: async () => undefined }));

it('keeps a restored session retryable when profile loading gets HTTP 503 before a snapshot exists', async () => {
  const user = { id: 'student' } as User;
  jest.mocked(authApi.me)
    .mockRejectedValueOnce(new ApiError({ code: 'MAINTENANCE', status: 503, message: 'Unavailable' }))
    .mockResolvedValueOnce(user);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(useAuth, { wrapper });

  await waitFor(() => expect(result.current.bootstrapError?.code).toBe('MAINTENANCE'));
  expect(result.current.status).toBe('loading');

  act(() => result.current.retryBootstrap());
  await waitFor(() => expect(result.current.status).toBe('authenticated'));
  expect(result.current.user).toEqual(user);
});
