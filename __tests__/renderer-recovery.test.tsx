import { act, renderHook } from '@testing-library/react-native';

import { useRendererRecovery } from '@/features/library/use-renderer-recovery';

/**
 * A PDF reader's WebView renderer that dies (Android onRenderProcessGone /
 * iOS onContentProcessDidTerminate) used to leave a blank screen forever.
 */
describe('useRendererRecovery', () => {
  function setup(maxRestarts?: number) {
    const reissue = jest.fn();
    const onGone = jest.fn();
    const hook = renderHook(() => useRendererRecovery({ reissue, onGone, maxRestarts }));
    return { reissue, onGone, hook };
  }

  it('remounts the WebView on a fresh grant the first time the renderer dies', () => {
    const { reissue, onGone, hook } = setup();
    expect(hook.result.current.key).toBe(0);
    act(() => hook.result.current.onRenderProcessGone({ nativeEvent: { didCrash: false } }));
    expect(hook.result.current.key).toBe(1);
    expect(hook.result.current.lost).toBe(false);
    expect(reissue).toHaveBeenCalledTimes(1);
    expect(onGone).toHaveBeenCalledWith({ didCrash: false, restarts: 0 });
  });

  it('stops restarting after the allowance and offers the retry instead', () => {
    const { reissue, hook } = setup();
    act(() => hook.result.current.onRenderProcessGone({ nativeEvent: { didCrash: true } }));
    act(() => hook.result.current.onContentProcessDidTerminate());
    expect(hook.result.current.lost).toBe(true);
    expect(hook.result.current.key).toBe(1); // no third mount
    expect(reissue).toHaveBeenCalledTimes(1);
  });

  it('retry mounts a fresh WebView on a fresh grant and restores the allowance', () => {
    const { reissue, hook } = setup();
    act(() => hook.result.current.onRenderProcessGone({ nativeEvent: {} }));
    act(() => hook.result.current.onRenderProcessGone({ nativeEvent: {} }));
    expect(hook.result.current.lost).toBe(true);

    act(() => hook.result.current.retry());
    expect(hook.result.current.lost).toBe(false);
    expect(hook.result.current.key).toBe(2);
    expect(reissue).toHaveBeenCalledTimes(2);

    // The allowance is back: the next death restarts again rather than giving up.
    act(() => hook.result.current.onRenderProcessGone({ nativeEvent: {} }));
    expect(hook.result.current.lost).toBe(false);
    expect(hook.result.current.key).toBe(3);
  });

  it('treats iOS content-process termination the same way', () => {
    const { reissue, onGone, hook } = setup();
    act(() => hook.result.current.onContentProcessDidTerminate());
    expect(hook.result.current.key).toBe(1);
    expect(reissue).toHaveBeenCalledTimes(1);
    expect(onGone).toHaveBeenCalledWith({ didCrash: null, restarts: 0 });
  });
});
