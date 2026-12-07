import { act, render } from '@testing-library/react-native';
import * as React from 'react';

/**
 * Reaching the end of a lesson must reach the route, which opens the next
 * lesson or closes the player.
 *
 * Android emulator, 2026-12-06: a 1:41 Widevine lesson played to its end and
 * the player stayed open with a Play button that did nothing. The `playToEnd`
 * listener had closed over the source from the render that created the player,
 * which is always `null`, so every ending was discarded until something
 * re-subscribed it: a hot swap (never for DRM, not before ~4 minutes otherwise)
 * or a quality change.
 */

type Listener = (payload: unknown) => void;
const mockPlayers: {
  duration: number;
  emit: (event: string, payload?: unknown) => void;
}[] = [];

jest.mock('expo-video', () => ({
  VideoView: () => null,
  createVideoPlayer: () => {
    const listeners = new Map<string, Set<Listener>>();
    const player = {
      status: 'idle',
      playing: false,
      currentTime: 0,
      duration: 0,
      bufferedPosition: 0,
      play: jest.fn(),
      pause: jest.fn(),
      release: jest.fn(),
      seekBy: jest.fn(),
      replaceAsync: jest.fn(async () => undefined),
      addListener: (event: string, fn: Listener) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
        return { remove: () => listeners.get(event)!.delete(fn) };
      },
      emit: (event: string, payload?: unknown) =>
        [...(listeners.get(event) ?? [])].forEach((fn) => fn(payload)),
    };
    mockPlayers.push(player);
    return player;
  },
}));
jest.mock('expo-screen-orientation', () => ({
  lockAsync: jest.fn(async () => undefined),
  unlockAsync: jest.fn(async () => undefined),
  OrientationLock: { LANDSCAPE: 5, PORTRAIT_UP: 3 },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@modules/content-protection', () => ({
  SecureContentView: ({ children }: { children: React.ReactNode }) => children,
  capabilities: { supportsSecureSurface: true },
}));
jest.mock('@/hooks/use-content-protection', () => ({
  useProtectedScreen: () => ({ blockReason: null }),
}));
jest.mock('@/hooks/use-network', () => ({
  useNetwork: () => ({ connected: true, metered: false }),
}));
jest.mock('@/hooks/use-translation', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
jest.mock('../src/features/video/components/PlayerControls', () => ({ PlayerControls: () => null }));
jest.mock('../src/features/video/components/PlayerDock', () => ({ PlayerDock: () => null }));
jest.mock('../src/features/video/components/PlayerHeader', () => ({ PlayerHeader: () => null }));
jest.mock('../src/features/video/components/PlayerSettingsSheet', () => ({
  PlayerSettingsSheet: () => null,
}));
jest.mock('../src/features/video/components/Watermark', () => ({ Watermark: () => null }));
jest.mock('@/components/ui/Button', () => ({ Button: () => null, IconButton: () => null }));
jest.mock('@/components/ui/ErrorState', () => ({ ErrorState: () => null }));
jest.mock('@/components/ui/Icon', () => ({ Icon: () => null }));
jest.mock('@/components/ui/Spinner', () => ({ Spinner: () => null }));
jest.mock('@/components/ui/Text', () => ({ Text: () => null }));
jest.mock('../src/features/video/usePlayAllowance', () => ({
  usePlayAllowance: () => ({ data: undefined }),
}));

const mockFlush = jest.fn(async () => undefined);
jest.mock('../src/features/video/useWatchProgress', () => ({
  useWatchProgress: () => ({ onTick: jest.fn(), flush: mockFlush, reachedCompletion: false }),
}));

let mockTicketState: Record<string, unknown>;
jest.mock('../src/features/video/usePlaybackTicket', () => ({
  usePlaybackTicket: () => mockTicketState,
}));

// eslint-disable-next-line import/first
import { ProtectedVideoPlayer } from '../src/features/video/ProtectedVideoPlayer';

const TICKET = {
  ticketId: 't1',
  manifestUrl: 'https://media.example/m/1.m3u8',
  playbackHeaders: {},
  drm: { scheme: 'none', licenseUrl: null, certificateUrl: null, licenseHeaders: {} },
  watermark: {},
  captions: [],
  resumePositionSeconds: 0,
};
const state = (ticket: unknown) => ({
  ticket,
  phase: ticket ? 'ready' : 'authorizing',
  error: null,
  reload: jest.fn(),
  reportPosition: jest.fn(),
});

const screen = (onEnded: () => void) => (
  <ProtectedVideoPlayer
    videoId="v1"
    lessonId="l1"
    courseId="c1"
    title="Lesson"
    onClose={jest.fn()}
    onEnded={onEnded}
  />
);

beforeEach(() => {
  mockPlayers.length = 0;
  mockFlush.mockClear();
  mockTicketState = state(null);
});

it('reports the end of the first source loaded into the player, once', async () => {
  const atMount = jest.fn();
  const latest = jest.fn();
  const view = render(screen(atMount));
  const player = mockPlayers[0]!;

  // The empty player reports an ending before any source exists: not a lesson.
  act(() => player.emit('playToEnd'));
  expect(atMount).not.toHaveBeenCalled();

  mockTicketState = state(TICKET);
  await act(async () => view.rerender(screen(latest)));
  act(() => player.emit('playToEnd')); // still no duration
  expect(latest).not.toHaveBeenCalled();

  player.duration = 101;
  act(() => player.emit('playToEnd'));
  act(() => player.emit('playToEnd')); // Android can repeat it

  expect(mockPlayers).toHaveLength(1);
  expect(mockFlush).toHaveBeenCalledWith(101);
  expect(latest).toHaveBeenCalledTimes(1);
  expect(atMount).not.toHaveBeenCalled();
});
