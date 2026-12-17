import * as React from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  type ScrollViewProps,
  View,
} from 'react-native';
import { type Edge, SafeAreaView } from 'react-native-safe-area-context';

import { SCREEN_EDGES } from '@/components/layout/safe-edges';
import { READABLE_COLUMN } from '@/hooks/use-readable-width';
import { useTheme } from '@/hooks/use-theme';
import { cn } from '@/utils/cn';

import { NetworkBanner } from '../feedback/NetworkBanner';

export interface ScreenProps {
  children: React.ReactNode;
  /** Wrap content in a ScrollView. Use false for FlashList-based screens. */
  scroll?: boolean;
  /** Pull-to-refresh handler; enables RefreshControl when provided. */
  onRefresh?: () => void;
  refreshing?: boolean;
  edges?: readonly Edge[];
  className?: string;
  contentClassName?: string;
  /** Adds standard horizontal gutters. */
  padded?: boolean;
  /** Hides the global offline banner (e.g. inside the fullscreen player). */
  hideNetworkBanner?: boolean;
  keyboardAvoiding?: boolean;
  scrollProps?: Omit<ScrollViewProps, 'children'>;
  /** Sticky footer (primary action bars). */
  footer?: React.ReactNode;
  /**
   * Replaces the themed ground with a fixed one. For brand surfaces such as
   * the auth screens, which stay on the mark's plate in both themes. Passed
   * instead of `bg-*` in `className` so there is no conflicting utility to
   * resolve — the ground is chosen once, here.
   */
  background?: string;
}

export function keyboardOverlap(frameY: number, height: number, keyboardY?: number) {
  return keyboardY === undefined ? 0 : Math.max(0, frameY + height - keyboardY);
}

/**
 * Screen shell.
 *
 * Handles the four things every screen otherwise re-implements: safe areas,
 * the offline banner, keyboard avoidance and pull-to-refresh — with the theme
 * colours already applied to the refresh spinner so it isn't invisible in
 * dark mode.
 */
export function Screen({
  children,
  scroll = true,
  onRefresh,
  refreshing = false,
  edges = SCREEN_EDGES,
  className,
  contentClassName,
  padded = true,
  hideNetworkBanner = false,
  keyboardAvoiding = true,
  scrollProps,
  footer,
  background,
}: ScreenProps) {
  const { colors } = useTheme();

  // Some edge-to-edge windows keep their full height above the IME. Measure
  // the remaining overlap after native resize so we only compensate once.
  const frame = React.useRef<View>(null);
  const [overlap, setOverlap] = React.useState(0);
  const measureKeyboard = React.useCallback(() => {
    if (Platform.OS !== 'android' || !keyboardAvoiding) return;
    frame.current?.measureInWindow((_x, y, _width, height) => {
      const keyboard = Keyboard.metrics();
      setOverlap(keyboardOverlap(y, height, keyboard?.screenY));
    });
  }, [keyboardAvoiding]);
  React.useEffect(() => {
    if (Platform.OS !== 'android' || !keyboardAvoiding) return;
    const show = Keyboard.addListener('keyboardDidShow', measureKeyboard);
    const hide = Keyboard.addListener('keyboardDidHide', () => setOverlap(0));
    return () => { show.remove(); hide.remove(); };
  }, [keyboardAvoiding, measureKeyboard]);

  const body = scroll ? (
    <ScrollView
      className="flex-1"
      contentContainerClassName={cn(
        padded && 'px-4',
        'pb-8',
        contentClassName
      )}
      keyboardShouldPersistTaps="handled"
      // iOS insets the scroll view for the keyboard itself, which keeps the
      // focused field visible without the parent having to guess a height.
      // Harmless on Android, where adjustResize already resized the window.
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        ) : undefined
      }
      {...scrollProps}
      // iPad: a centred reading column (use-readable-width). Undefined on
      // phones and Android, so their layout is unchanged.
      contentContainerStyle={[READABLE_COLUMN, scrollProps?.contentContainerStyle]}
    >
      {children}
    </ScrollView>
  ) : (
    <View className={cn('flex-1', padded && 'px-4', contentClassName)} style={READABLE_COLUMN}>
      {children}
    </View>
  );

  const wrapped = keyboardAvoiding && Platform.OS === 'ios' ? (
    <KeyboardAvoidingView
      className="flex-1"
      behavior="padding"
    >
      {body}
    </KeyboardAvoidingView>
  ) : (
    body
  );

  return (
    <SafeAreaView
      edges={edges}
      className={cn('flex-1', background ?? 'bg-background', className)}
    >
      {hideNetworkBanner ? null : <NetworkBanner />}
      <View ref={frame} collapsable={false} onLayout={measureKeyboard} style={{ flex: 1, paddingBottom: overlap }}>
        {wrapped}
        {footer ? (
          <View className="border-t border-border bg-surface px-4 pb-6 pt-3">
            <View style={READABLE_COLUMN}>{footer}</View>
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
