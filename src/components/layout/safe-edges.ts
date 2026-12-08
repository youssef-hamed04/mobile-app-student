import type { Edge } from 'react-native-safe-area-context';

/**
 * The safe-area edges every full screen pads.
 *
 * The sides are not optional. Turned to landscape, a phone's camera cutout and
 * its three-button navigation bar move to the left or right edge, and Android
 * draws the app edge to edge underneath them. A screen that padded only the
 * top put its first characters, cards and Back button under the cutout. iOS
 * reports side insets for the notch in landscape the same way.
 *
 * Inner, nested screens keep `edges={[]}`: the outer screen has already
 * applied the insets, and applying them twice would double the margin.
 */
export const SCREEN_EDGES: readonly Edge[] = ['top', 'left', 'right'];

/** For screens that also own the bottom edge (no tab bar under them). */
export const SCREEN_EDGES_WITH_BOTTOM: readonly Edge[] = ['top', 'bottom', 'left', 'right'];
