import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import * as React from 'react';

/**
 * Ticket rotation as the server sees it: a rotation is a HEARTBEAT that returns
 * the next ticket - it must never re-request a ticket (a new play), and the
 * heartbeat must keep carrying the live position across rotations. Together
 * with the player's lifecycle test, this is what keeps one lesson one play.
 */

jest.mock('@/services/content-protection', () => ({
  contentProtection: {
    canPlayProtectedContent: () => true,
    blockReason: () => null,
    getState: () => ({ available: true, recording: false, externalDisplay: false }),
  },
}));
let mockForeground: () => void = () => undefined;
jest.mock('@/hooks/use-app-state', () => ({
  useOnForeground: (cb: () => void) => {
    mockForeground = cb;
  },
}));

const mockRequestTicket = jest.fn();
const mockHeartbeat = jest.fn();
const mockRelease = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock('../src/features/video/api', () => ({
  videoApi: {
    requestTicket: (...a: unknown[]) => mockRequestTicket(...a),
    heartbeat: (...a: unknown[]) => mockHeartbeat(...a),
    release: (...a: unknown[]) => mockRelease(...a),
  },
}));

// eslint-disable-next-line import/first
import { ApiError } from '../src/api/errors';
// eslint-disable-next-line import/first
import { usePlaybackTicket } from '../src/features/video/usePlaybackTicket';

const TTL = 300;
function ticket(n: number, now: number) {
  return {
    ticketId: `t${n}`,
    manifestUrl: `https://media.example/m/${n}.m3u8`,
    playbackHeaders: {},
    drm: { scheme: 'none', licenseUrl: null, certificateUrl: null, licenseHeaders: {} },
    watermark: {},
    captions: [],
    expiresAt: new Date(now + TTL * 1000).toISOString(),
    ttlSeconds: TTL,
    resumePositionSeconds: 0,
    streamSessionId: 'play-1',
    heartbeatIntervalSeconds: 30,
  };
}

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('usePlaybackTicket: rotation keeps one play and a continuous heartbeat', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockRequestTicket.mockReset();
    mockHeartbeat.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('rotates through heartbeats only: one ticket request for three rotations, positions keep advancing', async () => {
    let n = 1;
    mockRequestTicket.mockImplementation(async () => ticket(n, Date.now()));
    mockHeartbeat.mockImplementation(async () => ({}));

    const { result } = renderHook(() => usePlaybackTicket('video-1'), { wrapper });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.phase).toBe('ready');
    expect(result.current.ticket?.ticketId).toBe('t1');

    const sentPositions: number[] = [];
    const sentIds: string[] = [];
    mockHeartbeat.mockImplementation(async (id: string, body: { positionSeconds: number }) => {
      sentIds.push(id);
      sentPositions.push(body.positionSeconds);
      return {};
    });

    let position = 0;
    for (let rotation = 1; rotation <= 3; rotation += 1) {
      // Play for most of the ticket's life, reporting positions as the player does.
      for (let s = 0; s < 8; s += 1) {
        position += 30;
        act(() => result.current.reportPosition(position, 30));
        await act(async () => {
          jest.advanceTimersByTime(30_000);
          await Promise.resolve();
        });
      }
      // The proactive rotation: the beat comes back with the next ticket.
      n += 1;
      mockHeartbeat.mockImplementationOnce(async (id: string, body: { positionSeconds: number }) => {
        sentIds.push(id);
        sentPositions.push(body.positionSeconds);
        return { ticket: ticket(n, Date.now()) };
      });
      await act(async () => {
        jest.advanceTimersByTime(30_000);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(result.current.ticket?.ticketId).toBe(`t${n}`);
      expect(result.current.phase === 'ready' || result.current.phase === 'refreshing').toBe(true);
    }

    // Keep playing on the last ticket: the next beat must carry it.
    position += 30;
    act(() => result.current.reportPosition(position, 30));
    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
    });

    // One play: the ticket was requested once, never again for a rotation.
    expect(mockRequestTicket).toHaveBeenCalledTimes(1);
    // The heartbeat moved to every new ticket in order, never back to an old one.
    const order = sentIds.filter((id, i) => i === 0 || id !== sentIds[i - 1]);
    expect(order).toEqual(['t1', 't2', 't3', 't4']);
    // ...and never reported a position backwards; the last beat has the live one.
    for (let i = 1; i < sentPositions.length; i += 1) {
      expect(sentPositions[i]).toBeGreaterThanOrEqual(sentPositions[i - 1]!);
    }
    expect(sentPositions[sentPositions.length - 1]).toBe(position);
  });

  it('never has two beats on the wire: a slow periodic beat that rotates does not let the rotation beat hit the released ticket', async () => {
    // The server as it behaves: a beat near expiry rotates and RELEASES the old
    // ticket at once; a beat on a released ticket ends the lesson.
    const released = new Set<string>();
    let n = 1;
    let issuedAt = 0;
    const server = (id: string) => {
      if (released.has(id)) {
        return { ok: false, terminate: { reason: 'Playback session already ended' } };
      }
      if (Date.now() - issuedAt >= (TTL - 60) * 1000) {
        released.add(id);
        n += 1;
        issuedAt = Date.now();
        return { ok: true, ticket: ticket(n, Date.now()) };
      }
      return { ok: true };
    };
    mockRequestTicket.mockImplementation(async () => {
      issuedAt = Date.now();
      return ticket(1, Date.now());
    });
    // Every beat is answered only when the test says so: a slow network.
    const wire: { id: string; answer: () => void }[] = [];
    mockHeartbeat.mockImplementation(
      (id: string) =>
        new Promise((resolve) => {
          wire.push({ id, answer: () => resolve(server(id)) });
        })
    );

    const { result } = renderHook(() => usePlaybackTicket('video-1'), { wrapper });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.ticket?.ticketId).toBe('t1');

    // Seven periodic beats come back promptly.
    for (let s = 0; s < 7; s += 1) {
      await act(async () => {
        jest.advanceTimersByTime(30_000);
        await Promise.resolve();
      });
      await act(async () => {
        wire.shift()!.answer();
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
    }
    // The 8th (240 s) is slow: still on the wire when the rotation timer fires (255 s).
    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
    });
    expect(wire).toHaveLength(1);
    await act(async () => {
      jest.advanceTimersByTime(15_000);
      await Promise.resolve();
    });
    // The rotation beat waits instead of racing it on the same ticket.
    expect(wire).toHaveLength(1);

    // The slow beat lands: the server rotates on it and releases t1.
    await act(async () => {
      wire.shift()!.answer();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    expect(result.current.ticket?.ticketId).toBe('t2');
    // The rotation beat stood down: nothing was sent on the released t1.
    expect(wire).toHaveLength(0);
    expect(result.current.phase).not.toBe('terminated');

    // The next beat goes out on t2 and is accepted.
    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
    });
    expect(wire.map((w) => w.id)).toEqual(['t2']);
    await act(async () => {
      wire.shift()!.answer();
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(result.current.phase === 'ready' || result.current.phase === 'refreshing').toBe(true);
    expect(mockHeartbeat.mock.calls.filter((c) => c[0] === 't1')).toHaveLength(8);
    expect(mockRequestTicket).toHaveBeenCalledTimes(1);
  });

  describe('a rotation whose answer is lost', () => {
    // Infinix X6728, 2026-12-20, and an emulator before it: the rotation beat
    // reached the server, which rotated and RELEASED the old ticket, but the
    // answer never came back. The next beat on the old id is answered "Playback
    // session already ended", and the lesson used to stop on a reload screen.
    const released = new Set<string>();
    let n = 1;
    let loseNextAnswer = false;
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    const beat = () =>
      act(async () => {
        jest.advanceTimersByTime(30_000);
        await flush();
      });

    const start = async () => {
      released.clear();
      n = 1;
      loseNextAnswer = false;
      mockRelease.mockClear();
      mockRequestTicket.mockImplementation(async () => ticket(n, Date.now()));
      mockHeartbeat.mockImplementation(async (id: string) => {
        if (released.has(id)) {
          return { ok: false, terminate: { reason: 'Playback session already ended' } };
        }
        if (loseNextAnswer) {
          loseNextAnswer = false;
          released.add(id);
          n += 1;
          throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
        }
        return { ok: true };
      });
      const hook = renderHook(() => usePlaybackTicket('video-1'), { wrapper });
      await act(flush);
      expect(hook.result.current.ticket?.ticketId).toBe('t1');
      loseNextAnswer = true;
      await beat();
      // A lost beat alone never ends playback.
      expect(hook.result.current.phase).toBe('ready');
      return hook;
    };

    it('is replaced by a fresh ticket without stopping the lesson', async () => {
      const { result } = await start();
      await beat();
      expect(result.current.phase).toBe('ready');
      expect(result.current.error).toBeNull();
      expect(result.current.ticket?.ticketId).toBe('t2');
      expect(mockRequestTicket).toHaveBeenCalledTimes(2);

      // The next beats go out on the new ticket, and a later loss recovers too.
      await beat();
      expect(mockHeartbeat.mock.calls.at(-1)![0]).toBe('t2');
      loseNextAnswer = true;
      await beat();
      await beat();
      expect(result.current.phase).toBe('ready');
      expect(result.current.ticket?.ticketId).toBe('t3');
    });

    it('keeps trying while the network is down, then recovers', async () => {
      const { result } = await start();
      mockRequestTicket.mockRejectedValueOnce(
        Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
      );
      await beat();
      expect(result.current.phase).toBe('ready');
      expect(result.current.ticket?.ticketId).toBe('t1');
      await beat();
      expect(result.current.phase).toBe('ready');
      expect(result.current.ticket?.ticketId).toBe('t2');
    });

    it('stops with the server\'s own reason when the fresh ticket is refused', async () => {
      const { result } = await start();
      mockRequestTicket.mockRejectedValueOnce(
        new ApiError({ code: 'NOT_ENROLLED', status: 403, message: 'no' })
      );
      await beat();
      expect(result.current.phase).toBe('denied');
      expect(result.current.error?.code).toBe('NOT_ENROLLED');
    });

    it('does not spend the hourly ticket allowance on a failing server', async () => {
      const { result } = await start();
      mockRequestTicket.mockClear();
      mockRequestTicket.mockRejectedValue(
        new ApiError({ code: 'SERVER_ERROR', status: 503, message: 'down' })
      );
      const askedAt: number[] = [];
      for (let s = 0; s < 600; s += 1) {
        await act(async () => {
          jest.advanceTimersByTime(1_000);
          await flush();
        });
        if (mockRequestTicket.mock.calls.length > askedAt.length) askedAt.push(s);
      }
      expect(askedAt).toHaveLength(3);
      expect(askedAt[1]! - askedAt[0]!).toBeGreaterThanOrEqual(29);
      expect(askedAt[2]! - askedAt[1]!).toBeGreaterThanOrEqual(29);
      expect(result.current.phase).toBe('expired');
    });

    it('plays on when the app returned to the foreground while the replacement was on the wire', async () => {
      const { result } = await start();
      let answer: (t: unknown) => void = () => undefined;
      mockRequestTicket.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      await beat();
      await act(async () => {
        jest.setSystemTime(Date.now() + TTL * 1000);
        mockForeground();
      });
      expect(result.current.phase).toBe('expired');
      await act(async () => {
        answer(ticket(2, Date.now()));
        await flush();
      });
      expect(result.current.phase).toBe('ready');
      expect(result.current.error).toBeNull();
      expect(result.current.ticket?.ticketId).toBe('t2');
    });

    it('reports the time watched on the ended ticket once, on its replacement', async () => {
      const { result } = await start();
      act(() => result.current.reportPosition(100, 12));
      await beat();
      await beat();
      const last = mockHeartbeat.mock.calls.at(-1)!;
      expect(last[0]).toBe('t2');
      expect(last[1]).toMatchObject({ watchedDeltaSeconds: 12 });
    });

    it('asks once: a replacement that is ended as well leaves the reload screen', async () => {
      const { result } = await start();
      released.add('t2');
      await beat();
      expect(result.current.ticket?.ticketId).toBe('t2');
      await beat();
      expect(result.current.phase).toBe('expired');
      expect(result.current.error?.code).toBe('PLAYBACK_TICKET_EXPIRED');
      expect(mockRequestTicket).toHaveBeenCalledTimes(2);

      // Reload still works from there.
      n = 3;
      await act(async () => {
        result.current.reload();
        await flush();
      });
      expect(result.current.phase).toBe('ready');
      expect(result.current.ticket?.ticketId).toBe('t3');
    });

    it('never resumes a stream the server revoked', async () => {
      const { result } = await start();
      mockHeartbeat.mockResolvedValue({ ok: false, terminate: { reason: 'NOT_ENROLLED' } });
      await beat();
      expect(result.current.phase).toBe('terminated');
      expect(mockRequestTicket).toHaveBeenCalledTimes(1);
    });

    it('hands the slot back when the lesson closes while the replacement is on the wire', async () => {
      const { unmount } = await start();
      let answer: (t: unknown) => void = () => undefined;
      mockRequestTicket.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      await beat();
      unmount();
      await act(async () => {
        answer(ticket(2, Date.now()));
        await flush();
      });
      expect(mockRelease).toHaveBeenCalledWith('t2');
    });
  });

  it('a new request starts clean: no frame shows the previous video\'s refusal', async () => {
    mockRequestTicket.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'X' }));
    const seen: { videoId: string; phase: string; error: boolean }[] = [];
    const { rerender, result } = renderHook(
      ({ videoId, enabled }: { videoId: string; enabled: boolean }) => {
        const state = usePlaybackTicket(videoId, { enabled });
        React.useLayoutEffect(() => {
          seen.push({ videoId, phase: state.phase, error: state.error !== null });
        });
        return state;
      },
      { wrapper, initialProps: { videoId: 'video-1', enabled: true } }
    );
    await act(async () => {
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(result.current.phase).toBe('denied');

    mockRequestTicket.mockImplementation(async () => ticket(2, Date.now()));
    rerender({ videoId: 'video-2', enabled: true });
    expect(seen.find((s) => s.videoId === 'video-2')).toEqual({
      videoId: 'video-2',
      phase: 'authorizing',
      error: false,
    });
    await act(async () => {
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(result.current.ticket?.ticketId).toBe('t2');
    expect(mockRequestTicket).toHaveBeenCalledTimes(2);

    rerender({ videoId: 'video-2', enabled: false });
    expect(result.current.phase).toBe('idle');
    expect(result.current.ticket).toBeNull();
    expect(mockRelease).toHaveBeenLastCalledWith('t2');
  });
});
