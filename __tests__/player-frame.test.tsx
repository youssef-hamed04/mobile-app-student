import { render } from '@testing-library/react-native';
import * as React from 'react';
import { Text } from 'react-native';

import { PlayerFrame } from '@/features/video/components/PlayerFrame';

/**
 * Entering or leaving fullscreen, or turning the phone on its side, swaps the
 * player between its portrait and immersive layouts. The picture must stay the
 * SAME native view through that swap.
 *
 * Android emulator, 2026-12-01: the two layouts placed the picture at different
 * places in the element tree, so React unmounted the VideoView and mounted a
 * new one on every toggle (a new SurfaceView each time, #1 to #11 in one
 * session). Media3 then had to detach the old surface and attach the new one;
 * once that took longer than its timeout the lesson failed with "Detaching
 * surface timed out" -> "This video stopped playing", and recovering cost a new
 * playback ticket.
 */
function Surface({ onMount, onUnmount }: { onMount: () => void; onUnmount: () => void }) {
  React.useEffect(() => {
    onMount();
    return onUnmount;
  }, [onMount, onUnmount]);
  return <Text>picture</Text>;
}

it('keeps the picture mounted while the layout switches between portrait and immersive', () => {
  const onMount = jest.fn();
  const onUnmount = jest.fn();
  const frame = (immersive: boolean) => (
    <PlayerFrame
      immersive={immersive}
      header={<Text>header</Text>}
      dock={<Text>dock</Text>}
      overlay={<Text>sheet</Text>}
    >
      <Surface onMount={onMount} onUnmount={onUnmount} />
    </PlayerFrame>
  );

  const view = render(frame(false));
  expect(view.getByText('header')).toBeTruthy();
  expect(view.getByText('dock')).toBeTruthy();

  for (const immersive of [true, false, true, false, true]) {
    view.rerender(frame(immersive));
    expect(view.getByText('picture')).toBeTruthy();
    expect(view.queryByText('header') !== null).toBe(!immersive);
    expect(view.queryByText('dock') !== null).toBe(!immersive);
    expect(view.getByText('sheet')).toBeTruthy();
  }

  expect(onMount).toHaveBeenCalledTimes(1);
  expect(onUnmount).not.toHaveBeenCalled();
});
