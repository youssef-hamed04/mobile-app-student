import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { Modal } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { CONTROLS_HIDE_DELAY_MS } from '@/constants';
import { PlayerSettingsSheet } from '@/features/video/components/PlayerSettingsSheet';
import { usePlayerControls } from '@/features/video/usePlayerControls';
import { usePlayerStore } from '@/store/player-store';

jest.mock('@/hooks/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/components/ui/Icon', () => ({ Icon: () => null }));

it('keeps controls visible during settings, seeking, held touches and paused playback', () => {
  jest.useFakeTimers();
  try {
    const hook = renderHook(
      ({
        playing,
        settings,
        scrubbing,
      }: {
        playing: boolean;
        settings: boolean;
        scrubbing: boolean;
      }) => usePlayerControls(playing, settings, scrubbing),
      {
        initialProps: { playing: true, settings: false, scrubbing: false },
      }
    );
    const expire = () =>
      act(() => jest.advanceTimersByTime(CONTROLS_HIDE_DELAY_MS + 1));
    expire();
    expect(hook.result.current.visible).toBe(false);
    hook.rerender({ playing: false, settings: false, scrubbing: false });
    expect(hook.result.current.visible).toBe(true);
    hook.rerender({ playing: true, settings: false, scrubbing: false });
    act(() => hook.result.current.toggle());
    act(() => hook.result.current.cancel());
    expire();
    expect(hook.result.current.visible).toBe(true);
    for (const props of [
      { playing: true, settings: true, scrubbing: false },
      { playing: true, settings: false, scrubbing: true },
      { playing: false, settings: false, scrubbing: false },
    ]) {
      hook.rerender(props);
      act(() => hook.result.current.reveal());
      expire();
      expect(hook.result.current.visible).toBe(true);
    }
    hook.unmount();
  } finally {
    jest.useRealTimers();
  }
});

it.each(['speed', 'quality'] as const)(
  'applies %s in the player window and dismisses once',
  (panel) => {
    const close = jest.fn();
    const view = render(
      <SafeAreaInsetsContext.Provider
        value={{ top: 0, bottom: 21, left: 44, right: 44 }}
      >
        <PlayerSettingsSheet
          visible
          initialPanel={panel}
          availableQualities={['720p']}
          captions={[]}
          activeCaption={null}
          onSelectCaption={jest.fn()}
          onClose={close}
          autoQualityLabel={null}
        />
      </SafeAreaInsetsContext.Provider>
    );
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    fireEvent.press(view.getByLabelText(panel === 'speed' ? '1.5×' : '720p'));
    expect(close).toHaveBeenCalledTimes(1);
    if (panel === 'speed') expect(usePlayerStore.getState().rate).toBe(1.5);
    else expect(usePlayerStore.getState().preferredQuality).toBe('720p');
  }
);
