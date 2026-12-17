import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { surfaceFor, isImmersive } from '@/features/video/layout';
import { READABLE_MAX_WIDTH, listGutter, readableColumn } from '@/hooks/use-readable-width';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

// iPad windows in points: 13-inch and 11-inch, both orientations, and the
// common multitasking widths (Slide Over, 1/3 and 1/2 Split View).
const IPAD_WINDOWS = [
  { width: 1032, height: 1376 },
  { width: 1376, height: 1032 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
  { width: 320, height: 1032 },
  { width: 507, height: 820 },
  { width: 678, height: 1024 },
];

describe('iPad reading column', () => {
  it('caps content at the reading width on a wide iPad window and centres it', () => {
    for (const w of IPAD_WINDOWS) {
      const gutter = listGutter(w.width, true);
      expect(gutter).toBeGreaterThanOrEqual(16);
      expect(w.width - 2 * gutter).toBeLessThanOrEqual(Math.max(READABLE_MAX_WIDTH, w.width - 32));
      if (w.width >= READABLE_MAX_WIDTH + 32) {
        expect(Math.abs(w.width - 2 * gutter - READABLE_MAX_WIDTH)).toBeLessThanOrEqual(1);
      } else {
        // Narrow multitasking windows keep the phone gutter and use all the width.
        expect(gutter).toBe(16);
      }
    }
  });

  it('leaves phones and Android exactly as they were', () => {
    for (const width of [320, 375, 393, 430, 932, 956, 1280]) {
      expect(listGutter(width, false)).toBe(16);
    }
    expect(readableColumn(false)).toBeUndefined();
    expect(readableColumn(true)).toEqual({ width: '100%', maxWidth: READABLE_MAX_WIDTH, alignSelf: 'center' });
  });

  it('applies the column in the shared screen shell and on every list screen', () => {
    const screen = read('src/components/ui/Screen.tsx');
    expect(screen).toMatch(/contentContainerStyle=\{\[READABLE_COLUMN, scrollProps\?\.contentContainerStyle\]\}/);
    for (const file of [
      'src/app/(tabs)/courses.tsx',
      'src/app/(tabs)/my-courses.tsx',
      'src/app/(tabs)/notifications.tsx',
      'src/app/library/index.tsx',
      'src/app/support/index.tsx',
      'src/app/wallet/index.tsx',
    ]) {
      const src = read(file);
      expect(src).toMatch(/useListGutter\(\)/);
      expect(src).not.toMatch(/paddingHorizontal: 16, paddingBottom: 24/);
    }
    for (const file of ['src/app/(tabs)/search.tsx', 'src/app/course/[courseId].tsx', 'src/app/lesson/[lessonId].tsx']) {
      expect(read(file)).toMatch(/contentContainerStyle=\{READABLE_COLUMN\}/);
    }
  });
});

describe('protected player on iPad', () => {
  it('fills the whole iPad window in fullscreen and in landscape, keeping the picture contained', () => {
    for (const w of IPAD_WINDOWS) {
      const immersive = isImmersive({ ...w, fullscreen: true });
      expect(immersive).toBe(true);
      expect(surfaceFor({ ...w, immersive, aspect: 16 / 9 })).toEqual(w);
    }
    // Landscape iPad without the toggle is immersive too.
    expect(isImmersive({ width: 1376, height: 1032, fullscreen: false })).toBe(true);
    expect(read('src/features/video/ProtectedVideoPlayer.tsx')).toMatch(/contentFit="contain"/);
  });

  it('uses the iPad width for the portrait band instead of a phone-sized one', () => {
    const band = surfaceFor({ width: 1032, height: 1376, immersive: false, aspect: 16 / 9 });
    expect(band).toEqual({ width: 1032, height: Math.round(1032 / (16 / 9)) });
  });

  it('still enters fullscreen where iPadOS refuses an orientation lock (Split View, Stage Manager)', () => {
    const player = read('src/features/video/ProtectedVideoPlayer.tsx');
    const toggle = player.slice(player.indexOf('const toggleFullscreen'), player.indexOf('// ---- render gates'));
    // The lock is best effort; the layout switch does not depend on it.
    expect(toggle).toMatch(/catch \{\s*log\.warn\('Orientation lock unavailable'\);\s*\}/);
    expect(toggle.indexOf('if (mounted.current) setFullscreen(next);')).toBeGreaterThan(toggle.indexOf('catch {'));
  });
});
