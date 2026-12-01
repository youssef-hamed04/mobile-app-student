import * as React from 'react';

import { CONTROLS_HIDE_DELAY_MS } from '@/constants';

export function usePlayerControls(
  playing: boolean,
  settingsOpen: boolean,
  scrubbing: boolean
) {
  const [visible, setVisible] = React.useState(true);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = React.useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const schedule = React.useCallback(() => {
    cancel();
    if (playing && !settingsOpen && !scrubbing) {
      timer.current = setTimeout(() => setVisible(false), CONTROLS_HIDE_DELAY_MS);
    }
  }, [cancel, playing, settingsOpen, scrubbing]);
  const reveal = React.useCallback(() => {
    setVisible(true);
    schedule();
  }, [schedule]);
  React.useEffect(() => {
    schedule();
    return cancel;
  }, [schedule, cancel]);
  const toggle = () => {
    setVisible((value) => !value);
    schedule();
  };
  return { visible: visible || !playing || settingsOpen || scrubbing, reveal, toggle, cancel, schedule };
}
