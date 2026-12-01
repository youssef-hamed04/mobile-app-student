import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { keyboardOverlap } from '@/components/ui/Screen';

jest.mock('@/components/feedback/NetworkBanner', () => ({ NetworkBanner: () => null }));

const source = (name: string) =>
  readFileSync(join(__dirname, '..', 'src', name), 'utf8');

it.each([
  [0, 750, 450, 300],
  [24, 426, 450, 0],
  [24, 500, 450, 74],
  [0, 750, undefined, 0],
])(
  'compensates only for the IME still covering the frame',
  (y, height, keyboardY, expected) => {
    expect(keyboardOverlap(y!, height!, keyboardY)).toBe(expected);
  }
);

it.each(['app/viewer/[attachmentId].tsx', 'app/library/reader/[partId].tsx'])(
  '%s scopes its header and document to the reader presentation',
  (path) => {
    const reader = source(path);
    expect(reader).toMatch(/<ReaderFrame>\s*<ReaderContent \/>/);
    expect(reader.indexOf('<AppBar')).toBeLessThan(reader.indexOf('<WebView'));
    expect(source('components/layout/ReaderFrame.tsx')).toMatch(
      /<SafeAreaProvider>\s*<SafeAreaView/
    );
  }
);

it('keeps the tap target above video and below the interactive controls and watermark', () => {
  const tree = source('features/video/ProtectedVideoPlayer.tsx');
  const target = tree.indexOf('onPress={controls.toggle}');
  expect(target).toBeGreaterThan(tree.indexOf('<VideoView'));
  expect(target).toBeLessThan(tree.indexOf('<PlayerControls'));
  expect(tree.indexOf('<PlayerControls')).toBeLessThan(tree.indexOf('<Watermark'));
  expect(tree).toMatch(/onPress={controls.toggle}\s*className="absolute inset-0"/);
});

it('dismisses the warning independently of the rotating ticket and play allowance', () => {
  const tree = source('features/video/ProtectedVideoPlayer.tsx');
  expect(tree).toContain('dismissedWarning !== videoId');
  expect(tree).toContain('onPress={() => setDismissedWarning(videoId)}');
  expect(tree.match(/setDismissedWarning\(null\)/g)).toHaveLength(1);
  expect(tree).toMatch(/setDismissedWarning\(null\);\s*reissue\(\)/);
});
