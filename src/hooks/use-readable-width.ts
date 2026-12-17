import { Platform, type ViewStyle, useWindowDimensions } from 'react-native';

/**
 * Reading width on iPad.
 *
 * The app is laid out with flex, so on a native iPad every screen already
 * spans the iPad's own window (full screen, Split View, Slide Over, Stage
 * Manager). On a 13-inch iPad in landscape that is 1366 pt: list rows and text
 * stretched that far are hard to read. Content is therefore kept to a centred
 * column of at most READABLE_MAX_WIDTH; the screen itself, its background, its
 * scroll area and the app bar still use the whole window.
 *
 * Phones and Android are unchanged: there is no cap and the gutter stays 16.
 * The protected player and the document readers never use this; they fill the
 * window.
 */
export const READABLE_MAX_WIDTH = 840;

/** True on a native iPad, and for the iPad app running on an Apple silicon Mac. */
export const IS_IPAD = Platform.OS === 'ios' && (Platform as { isPad?: boolean }).isPad === true;

/** Side padding that keeps list content inside the reading column. */
export function listGutter(windowWidth: number, isPad: boolean = IS_IPAD, base = 16): number {
  if (!isPad) return base;
  return Math.max(base, Math.round((windowWidth - READABLE_MAX_WIDTH) / 2));
}

/** `listGutter` for the current window; follows rotation and multitasking resizes. */
export function useListGutter(base = 16): number {
  const { width } = useWindowDimensions();
  return listGutter(width, IS_IPAD, base);
}

/** Style for a scroll view's content container: a centred column on iPad, nothing elsewhere. */
export function readableColumn(isPad: boolean = IS_IPAD): ViewStyle | undefined {
  return isPad ? { width: '100%', maxWidth: READABLE_MAX_WIDTH, alignSelf: 'center' } : undefined;
}

export const READABLE_COLUMN = readableColumn();
