import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Regression: a student activated Math 1 on the website and tapped Open App.
 * My courses fetched it and inserted it at the top, but the list stayed where
 * it was, so the new course sat above the visible area and looked missing.
 *
 * FlashList 2 holds the scroll position when items are inserted above it,
 * unless it is told not to. These lists put new items first.
 */

const APP = path.join(__dirname, '..', 'src', 'app');

function listsIn(file: string): string[] {
  const text = fs.readFileSync(path.join(APP, file), 'utf8');
  return text
    .split('<FlashList')
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf('ListEmptyComponent')));
}

const SHOWS_NEW_ITEMS = /maintainVisibleContentPosition=\{\{ disabled: true \}\}/;

describe('lists that put new items first', () => {
  it('show a newly activated course in My courses', () => {
    const [list] = listsIn('(tabs)/my-courses.tsx');
    expect(list).toMatch(SHOWS_NEW_ITEMS);
  });

  it('show a newly activated document in My documents', () => {
    const list = listsIn('library/index.tsx').find((l) => l.includes('mine.data'));
    expect(list).toMatch(SHOWS_NEW_ITEMS);
  });

  it('show a new alert', () => {
    const [list] = listsIn('(tabs)/notifications.tsx');
    expect(list).toMatch(SHOWS_NEW_ITEMS);
  });
});
