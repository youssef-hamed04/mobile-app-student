import { act, renderHook } from '@testing-library/react-native';

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(async () => undefined) }),
}));
const mockNetwork = { connected: false };
jest.mock('@/hooks/use-network', () => ({ useNetwork: () => mockNetwork }));
jest.mock('../src/features/video/api', () => ({
  videoApi: {
    saveProgress: jest.fn(async () => undefined),
    flushProgressBatch: jest.fn(async () => undefined),
  },
}));

/* eslint-disable import/first */
import { videoApi } from '../src/features/video/api';
import { useWatchProgress } from '../src/features/video/useWatchProgress';
import { KvKeys, kvJson } from '../src/services/kv';
/* eslint-enable import/first */

const saveProgress = jest.mocked(videoApi.saveProgress);
const flushProgressBatch = jest.mocked(videoApi.flushProgressBatch);

beforeEach(() => {
  jest.clearAllMocks();
  mockNetwork.connected = false;
  kvJson.remove(KvKeys.progressQueue);
});

/**
 * While a renewed source loads, the native player does not know its length. An
 * unknown length was read as one second, so any position counted as complete.
 */
it.each([0, -9223372474941440, NaN])(
  'does not complete a lesson whose length is unknown (%p)',
  async (unknown) => {
    const { result, unmount } = renderHook(() => useWatchProgress('l1', 'c1', undefined));

    await act(async () => result.current.onTick(400, unknown));
    expect(result.current.completionPercent).toBe(0);
    expect(result.current.reachedCompletion).toBe(false);

    await act(async () => result.current.onTick(2100, 2242));
    expect(result.current.reachedCompletion).toBe(true);
    unmount();
  }
);

/**
 * Android emulator, 2026-12-07: a save failed at 1:09 and was queued, later
 * saves reached 3:38, and opening the lesson again replayed the queue. The
 * server stores the position it is sent, so the lesson resumed at 1:09.
 */
it.each([
  ['before a newer save', false],
  ['after a newer save', true],
])('does not replay a position that failed %s got through', async (_when, failsLate) => {
  let fail: () => void = () => undefined;
  const first = renderHook(() => useWatchProgress('l1', 'c1', undefined));
  await act(async () => first.result.current.onTick(68, 2242));
  saveProgress.mockImplementationOnce(
    () => new Promise((_resolve, reject) => (fail = () => reject(new Error('Server unreachable'))))
  );
  await act(async () => first.result.current.onTick(69, 2242));
  await act(async () => void first.result.current.flush(69));
  if (!failsLate) await act(async () => fail());
  await act(async () => first.result.current.flush(218));
  if (failsLate) await act(async () => fail());
  expect(saveProgress).toHaveBeenLastCalledWith(
    expect.objectContaining({ lessonId: 'l1', positionSeconds: 218 })
  );
  first.unmount();

  mockNetwork.connected = true;
  const second = renderHook(() => useWatchProgress('l1', 'c1', undefined));
  await act(async () => undefined);

  // The unsent watch time still goes out, at the position the student reached.
  expect(flushProgressBatch).toHaveBeenCalledTimes(1);
  expect(flushProgressBatch.mock.calls[0]![0]).toEqual([
    { lessonId: 'l1', positionSeconds: 218, watchedSeconds: 1 },
  ]);
  expect(kvJson.get(KvKeys.progressQueue, [])).toEqual([]);
  second.unmount();
});
