import { Stack, router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import * as React from 'react';
import { Text } from 'react-native';

import * as nativeIntent from '@/app/+native-intent';

/**
 * The activation portal opens the bare `eduplatform://`. Android emulator,
 * 2026-12-06: each return to a running app opened the root again above the
 * current screen, so leaving the app took one Back, then two after one return
 * and five after four. A return must only bring the app forward.
 */
const mockListeners = new Set<(e: { url: string }) => void>();
jest.mock('expo-linking', () => ({
  ...jest.requireActual('expo-linking'),
  createURL: (path: string) => `eduplatform://${path}`,
  resolveScheme: () => 'eduplatform',
  addEventListener: (_type: string, fn: (e: { url: string }) => void) => {
    mockListeners.add(fn);
    return { remove: () => mockListeners.delete(fn) };
  },
}));

const page = (name: string) => {
  const Page = () => <Text>{name}</Text>;
  return Page;
};

/** A link arriving while the app is running, through the router's own listener. */
const systemLink = (url: string) =>
  act(async () => {
    expect(mockListeners.size).toBeGreaterThan(0);
    for (const fn of [...mockListeners]) fn({ url });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

const count = (text: string) =>
  screen.queryAllByText(text, { includeHiddenElements: true }).length;

beforeEach(() => {
  mockListeners.clear();
  renderRouter(
    {
      _layout: () => <Stack />,
      index: page('home'),
      'course/[courseId]': page('course'),
      '+native-intent': nativeIntent as never,
    },
    { initialUrl: '/' }
  );
});

it('stays on the one Home however many times the portal link is used', async () => {
  for (let i = 0; i < 4; i += 1) await systemLink('eduplatform://');
  expect(count('home')).toBe(1);
  expect(router.canGoBack()).toBe(false);
});

it('keeps the screen the student was on, with nothing opened above it', async () => {
  act(() => router.push('/course/c1'));
  await systemLink('eduplatform://');
  await systemLink('eduplatform:///');
  expect(screen.getByText('course')).toBeTruthy();
  expect(count('course')).toBe(1);
  expect(count('home')).toBe(1);
});

it('still opens every other link', async () => {
  await systemLink('eduplatform://course/c1');
  expect(screen.getByText('course')).toBeTruthy();
});

it('lets a cold start through to the index gate', () => {
  expect(nativeIntent.redirectSystemPath({ path: 'eduplatform://', initial: true })).toBe(
    'eduplatform://'
  );
});
