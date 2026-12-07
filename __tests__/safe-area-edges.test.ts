import * as fs from 'node:fs';
import * as path from 'node:path';

import { SCREEN_EDGES, SCREEN_EDGES_WITH_BOTTOM } from '@/components/layout/safe-edges';

/**
 * Regression: Android 14, landscape, a camera cutout on the left. Every screen
 * padded only the top safe-area edge, so Home's greeting, cards and the
 * course screens' Back button were drawn under the cutout (and under a
 * three-button navigation bar on the other side).
 *
 * Every full screen must pad the sides as well. Nested screens pass `[]`,
 * because their outer screen already did.
 */

const SRC = path.join(__dirname, '..', 'src');

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx$/.test(e.name) ? [p] : [];
  });
}

const files = sources(SRC).map((p) => ({
  file: path.relative(SRC, p).split(path.sep).join('/'),
  text: fs.readFileSync(p, 'utf8'),
}));

describe('safe-area edges', () => {
  it('include both sides in the shared screen sets', () => {
    expect(SCREEN_EDGES).toEqual(expect.arrayContaining(['top', 'left', 'right']));
    expect(SCREEN_EDGES_WITH_BOTTOM).toEqual(
      expect.arrayContaining(['top', 'bottom', 'left', 'right'])
    );
  });

  it('are never a literal list that names the top but not the sides', () => {
    const offenders: string[] = [];
    for (const { file, text } of files) {
      for (const m of text.matchAll(/edges=\{\s*\[([^\]]*)\]\s*\}/g)) {
        const list = m[1] ?? '';
        if (list.trim() === '') continue; // nested screen
        if (!/'left'/.test(list) || !/'right'/.test(list)) offenders.push(`${file}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('default to the shared set in the Screen primitive', () => {
    const screen = files.find((f) => f.file === 'components/ui/Screen.tsx');
    expect(screen?.text).toMatch(/edges = SCREEN_EDGES,/);
  });

  it('are applied by every route, or the route manages its own insets', () => {
    // The video player is the one exception: its immersive layout places the
    // picture edge to edge and offsets its own controls by the insets.
    const OWN_INSETS = new Set(['app/player/[videoId].tsx']);
    const missing = files
      .filter((f) => f.file.startsWith('app/') && !f.file.endsWith('_layout.tsx'))
      .filter((f) => !OWN_INSETS.has(f.file))
      .filter((f) => !/SafeAreaView|<Screen|ReaderFrame|<Redirect/.test(f.text))
      .map((f) => f.file);
    expect(missing).toEqual([]);
  });

  it('include the bottom on every route that has no tab bar under it', () => {
    // With three-button navigation the end of a pushed screen stayed under the
    // navigation bar: the lower half of Edit profile's Save, the last Library
    // card. The tab bar pads the bottom for the tab screens.
    const offenders = files
      .filter((f) => f.file.startsWith('app/') && !f.file.startsWith('app/(tabs)/'))
      .filter((f) => /edges=\{SCREEN_EDGES\}|<Screen>/.test(f.text))
      .map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('pad the tab bar on both sides', () => {
    const tabs = files.find((f) => f.file === 'app/(tabs)/_layout.tsx');
    expect(tabs?.text).toMatch(/paddingLeft: insets\.left/);
    expect(tabs?.text).toMatch(/paddingRight: insets\.right/);
  });

  it('keep the player offsetting its overlay by the side insets', () => {
    const player = files.find((f) => f.file === 'features/video/ProtectedVideoPlayer.tsx');
    expect(player?.text).toMatch(/left: immersive \? insets\.left : 0/);
    expect(player?.text).toMatch(/right: immersive \? insets\.right : 0/);
  });
});
