import { act, render } from '@testing-library/react-native';
import * as React from 'react';
import { AppState } from 'react-native';

/**
 * A second display pauses the lesson and hides it while it is connected; the
 * lesson carries on when it goes. Some phones open one for a moment on their
 * own (Redmi Note 11S, 2026-12-25: every three minutes).
 */

type Listener = (payload: unknown) => void;
const mockPlayers: {
  status: string;
  duration: number;
  currentTime: number;
  play: jest.Mock;
  pause: jest.Mock;
  replaceAsync: jest.Mock;
  emit: (event: string, payload?: unknown) => void;
}[] = [];

let mockThreat: (threat: string, state: { externalDisplay: boolean; recording: boolean }) => void;
let mockBlockReason: string | null = null;
const mockTexts: string[] = [];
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
  useProtectedScreen: (options: { onThreat: typeof mockThreat }) => {
    mockThreat = options.onThreat;
    return { blockReason: mockBlockReason };
  },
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
jest.mock('@/components/ui/Text', () => ({
  Text: ({ children }: { children: unknown }) => {
    mockTexts.push(String(children));
    return null;
  },
}));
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
  AppState.currentState = 'active';
  mockPlayers.length = 0;
  mockButtons.clear();
  mockTexts.length = 0;
  mockBlockReason = null;
  mockFlush.mockClear();
  mockTicketState = state(null);
});

const DISPLAY_ON = { externalDisplay: true, recording: false };
const DISPLAY_OFF = { externalDisplay: false, recording: false };

const open = async (playing: boolean) => {
  const view = render(screen(jest.fn()));
  mockTicketState = state(TICKET);
  await act(async () => view.rerender(screen(jest.fn())));
  const player = mockPlayers[0]!;
  player.duration = 3600;
  player.status = 'readyToPlay';
  act(() => player.emit('statusChange', { status: 'readyToPlay' }));
  act(() => player.emit('playingChange', { isPlaying: playing }));
  player.play.mockClear();
  player.pause.mockClear();
  // The native player answers a pause with its own event.
  player.pause.mockImplementation(() => player.emit('playingChange', { isPlaying: false }));
  return { view, player };
};

it('pauses while a second display is connected and carries on when it goes', async () => {
  const { player } = await open(true);
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
  expect(player.pause).toHaveBeenCalledTimes(1);
  expect(player.play).not.toHaveBeenCalled();

  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
  expect(player.play).toHaveBeenCalledTimes(1);
});

it('pauses again when the display returns before the player has reported playing', async () => {
  const { player } = await open(true);
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
  expect(player.pause).toHaveBeenCalledTimes(2);
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
  expect(player.play).toHaveBeenCalledTimes(2);
});

it('does not start playing in the background', async () => {
  const { player } = await open(true);
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
  AppState.currentState = 'background';
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
  expect(player.play).not.toHaveBeenCalled();
});

it('asks for no new ticket and loads nothing again, so no extra view is used', async () => {
  const { view, player } = await open(true);
  player.replaceAsync.mockClear();
  for (let i = 0; i < 5; i++) {
    act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
    mockBlockReason = 'external-display';
    view.rerender(screen(jest.fn()));
    mockBlockReason = null;
    act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
    view.rerender(screen(jest.fn()));
    act(() => player.emit('playingChange', { isPlaying: true }));
  }
  expect(player.play).toHaveBeenCalledTimes(5);
  expect(player.replaceAsync).not.toHaveBeenCalled();
  expect(mockPlayers).toHaveLength(1);
  expect(mockTicketState.reload).not.toHaveBeenCalled();
});

it('does not start a lesson the student had paused', async () => {
  const { player } = await open(false);
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
  act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
  expect(player.play).not.toHaveBeenCalled();
});

it('stays paused after a recording or a screenshot seen while the display was connected', async () => {
  for (const threat of ['RECORDING_STARTED', 'SCREENSHOT']) {
    mockPlayers.length = 0;
    mockTicketState = state(null);
    const { view, player } = await open(true);
    act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_ON));
    act(() => mockThreat(threat, { externalDisplay: true, recording: threat !== 'SCREENSHOT' }));
    act(() => mockThreat('EXTERNAL_DISPLAY', DISPLAY_OFF));
    expect(player.play).not.toHaveBeenCalled();
    view.unmount();
  }
});

it('says what it saw: a connected screen is not called a recording', async () => {
  const { view } = await open(true);
  for (const [reason, title] of [
    ['external-display', 'player.externalDisplayTitle'],
    ['recording', 'player.recordingDetectedTitle'],
  ] as const) {
    mockTexts.length = 0;
    mockBlockReason = reason;
    view.rerender(screen(jest.fn()));
    expect(mockTexts).toContain(title);
  }
});
