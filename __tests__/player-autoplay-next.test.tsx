import { Stack, router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import * as React from 'react';
import { Text } from 'react-native';

import PlayerRoute from '@/app/player/[videoId]';
import { usePlayerStore } from '@/store/player-store';

/**
 * The end of a lesson opens the next one. The next lesson must get a player of
 * its own: one carried over would keep the finished lesson's position, its
 * resume decision and its "already ended" mark. It must also replace the
 * finished one, so one Back leaves the player.
 */
const mockPlayers: { mounts: string[]; props: { videoId: string; onEnded: () => void } | null } = {
  mounts: [],
  props: null,
};
function MockPlayer(props: { videoId: string; onEnded: () => void }) {
  const [first] = React.useState(props.videoId);
  React.useEffect(() => {
    mockPlayers.props = props;
  });
  React.useEffect(() => {
    mockPlayers.mounts.push(first);
  }, [first]);
  return <Text>{`player ${first}`}</Text>;
}
jest.mock('@/features/video/ProtectedVideoPlayer', () => ({
  ProtectedVideoPlayer: (props: never) => MockPlayer(props),
}));
jest.mock('@/hooks/use-translation', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
jest.mock('@/components/ui/ErrorState', () => ({ ErrorState: () => null }));
jest.mock('@/components/ui/Spinner', () => ({ Spinner: () => null }));

const mockNext: Record<string, string | null> = { v1: 'v2', v2: null };
jest.mock('@/features/lessons/hooks', () => ({
  useLessonByVideo: (videoId: string) => ({
    data: {
      id: `l-${videoId}`,
      courseId: 'c1',
      title: videoId,
      video: { id: videoId, availableQualities: [] },
      completionRule: { type: 'WATCH_FULL' },
      nextVideoId: mockNext[videoId],
    },
  }),
  useMarkLessonComplete: () => ({ mutate: jest.fn() }),
}));

beforeEach(() => {
  mockPlayers.mounts = [];
  usePlayerStore.setState({ autoplayNext: true });
  renderRouter(
    { _layout: () => <Stack />, index: () => <Text>course</Text>, 'player/[videoId]': PlayerRoute },
    { initialUrl: '/' }
  );
  act(() => router.push('/player/v1'));
});

it('gives the next lesson a new player, replaces the old one, and closes after the last', () => {
  act(() => mockPlayers.props!.onEnded());
  expect(screen.getByText('player v2')).toBeTruthy();
  expect(mockPlayers.mounts).toEqual(['v1', 'v2']);

  act(() => mockPlayers.props!.onEnded());
  expect(screen.getByText('course')).toBeTruthy();
  expect(router.canGoBack()).toBe(false);
});

it('closes instead of opening the next lesson when autoplay is off', () => {
  act(() => usePlayerStore.setState({ autoplayNext: false }));
  act(() => mockPlayers.props!.onEnded());
  expect(screen.getByText('course')).toBeTruthy();
  expect(mockPlayers.mounts).toEqual(['v1']);
});
