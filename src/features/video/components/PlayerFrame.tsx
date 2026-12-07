import * as React from 'react';
import { View } from 'react-native';

/**
 * The player screen's shell, shared by the portrait and immersive layouts.
 *
 * The picture (`children`) sits at the same place in the element tree in both
 * layouts; only the header and dock around it come and go. React therefore
 * keeps the same native VideoView when the student enters or leaves fullscreen
 * or turns the phone. Returning two different trees, as the player once did,
 * unmounted the VideoView on every switch: Media3 had to detach its surface and
 * attach a new one, and when that took too long the lesson failed with
 * "Detaching surface timed out" (see __tests__/player-frame.test.tsx).
 *
 * The header and dock slots hold `null` in the immersive layout instead of
 * being left out, so the picture's position among the children never moves.
 */
export function PlayerFrame({
  immersive,
  header,
  dock,
  overlay,
  children,
}: {
  immersive: boolean;
  header: React.ReactNode;
  dock: React.ReactNode;
  /** Drawn above everything in both layouts (the settings sheet). */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <View className="flex-1 bg-black">
      {immersive ? null : header}
      <View className="flex-1 items-center justify-center">{children}</View>
      {immersive ? null : dock}
      {overlay}
    </View>
  );
}
