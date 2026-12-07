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
  status: string;
  duration: number;
  currentTime: number;
  play: jest.Mock;
  emit: (event: string, payload?: unknown) => void;
}[] = [];

/** The `onPress` of every labelled button rendered since the last reset. */
const mockButtons = new Map<string, () => void>();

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
let mockDock: { duration: number; onSeek: (seconds: number) => void };
jest.mock('../src/features/video/components/PlayerDock', () => ({
  PlayerDock: (props: typeof mockDock) => {
    mockDock = props;
    return null;
  },
}));
jest.mock('../src/features/video/components/PlayerHeader', () => ({ PlayerHeader: () => null }));
jest.mock('../src/features/video/components/PlayerSettingsSheet', () => ({
  PlayerSettingsSheet: () => null,
}));
jest.mock('../src/features/video/components/Watermark', () => ({ Watermark: () => null }));
jest.mock('@/components/ui/Button', () => ({
  Button: (props: { label: string; onPress: () => void }) => {
    mockButtons.set(props.label, props.onPress);
    return null;
  },
  IconButton: () => null,
}));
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
  mockButtons.clear();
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

/**
 * Where a lesson starts. The saved position comes with the first grant; every
 * rotated grant carries a newer one, which must not ask or seek again.
 */
describe('resume', () => {
  const open = async (resumePositionSeconds: number, duration: number) => {
    const view = render(screen(jest.fn()));
    mockTicketState = state({ ...TICKET, resumePositionSeconds });
    await act(async () => view.rerender(screen(jest.fn())));
    const player = mockPlayers[0]!;
    player.duration = duration;
    player.status = 'readyToPlay';
    act(() => player.emit('statusChange', { status: 'readyToPlay' }));
    return { view, player };
  };

  it('asks past the threshold, seeks only on the answer, and asks once across rotations', async () => {
    const { view, player } = await open(600, 3600);
    expect(player.currentTime).toBe(0);
    act(() => mockButtons.get('player.resume')!());
    expect(player.currentTime).toBe(600);
    expect(player.play).toHaveBeenCalledTimes(1);

    mockButtons.clear();
    mockTicketState = state({
      ...TICKET,
      ticketId: 't2',
      manifestUrl: 'https://media.example/m/2.m3u8',
      resumePositionSeconds: 840,
    });
    await act(async () => view.rerender(screen(jest.fn())));
    expect(mockButtons.has('player.resume')).toBe(false);
    expect(player.currentTime).toBe(600);
    view.unmount();
  });

  it('starts over when the saved position is the end of the lesson', async () => {
    const { player } = await open(100, 101);
    act(() => mockButtons.get('player.resume')!());
    expect(player.currentTime).toBe(0);
  });

  it('continues silently from an early position, once the player can seek, still paused', async () => {
    const { player } = await open(12, 3600);
    expect(mockButtons.has('player.resume')).toBe(false);
    expect(player.currentTime).toBe(12);
    expect(player.play).not.toHaveBeenCalled();
  });

  it('never lands at the end of a very short lesson, which would close it at once', async () => {
    const { player } = await open(19, 20);
    expect(player.currentTime).toBe(0);
  });
});

/**
 * Android emulator, 2026-12-07: while the source of a renewed ticket loads, the
 * native player has no length (0, or Media3's "unset", a huge negative number).
 * The seek bar took that as the lesson's length and shrank to one second, so a
 * tap in its middle threw the student back to the start.
 */
it.each([0, -9223372474941440, NaN])(
  'keeps the lesson length while a renewed source has none (%p)',
  async (unknown) => {
    const view = render(screen(jest.fn()));
    mockTicketState = state(TICKET);
    await act(async () => view.rerender(screen(jest.fn())));
    const player = mockPlayers[0]!;
    player.status = 'readyToPlay';
    player.duration = 2242;
    act(() => player.emit('statusChange', { status: 'readyToPlay' }));
    expect(mockDock.duration).toBe(2242);

    player.duration = unknown;
    act(() => player.emit('statusChange', { status: 'readyToPlay' }));
    expect(mockDock.duration).toBe(2242);
    view.unmount();
  }
);
