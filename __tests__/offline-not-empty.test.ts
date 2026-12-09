import * as fs from 'node:fs';
import * as path from 'node:path';

import { QueryObserver, onlineManager } from '@tanstack/react-query';

import { networkError, toApiError } from '@/api/errors';
import { loadError } from '@/api/load-error';
import { queryClient } from '@/api/query-client';

/**
 * Regression: a student with three courses opened My courses offline and read
 * "No active courses". Alerts said "You're all caught up", and a PDF failed
 * with an unexplained "Something went wrong".
 *
 * The first attempt runs and fails, then TanStack Query pauses the retry until
 * the phone is back online. A paused query is neither loading nor failed, so
 * the screens fell through to their empty state.
 */

const watch = (key: string, queryFn: () => Promise<unknown>) => {
  const observer = new QueryObserver(queryClient, { queryKey: [key], queryFn, retryDelay: 1, gcTime: Infinity });
  const stop = observer.subscribe(() => undefined);
  return { observer, stop };
};

const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(done()).toBe(true);
};

const offline = () => Promise.reject(networkError('offline'));

describe('a query paused because the phone is offline', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
    queryClient.clear();
  });

  it('counts as a connection error when there is nothing to show', async () => {
    onlineManager.setOnline(false);
    const { observer, stop } = watch('empty', offline);
    await until(() => observer.getCurrentResult().isPaused);

    const result = observer.getCurrentResult();
    // What the screens used to look at: not loading, not failed.
    expect([result.isLoading, result.isError]).toEqual([false, false]);
    expect(loadError(result)).toMatchObject({ code: 'NETWORK_OFFLINE', retryable: true });
    stop();
  });

  it('keeps showing content that is already there', async () => {
    onlineManager.setOnline(false);
    queryClient.setQueryData(['cached'], ['Math 1'], { updatedAt: 1 });
    const { observer, stop } = watch('cached', offline);
    await until(() => observer.getCurrentResult().isPaused);

    expect(observer.getCurrentResult().data).toEqual(['Math 1']);
    expect(loadError(observer.getCurrentResult())).toBeNull();
    stop();
  });

  it('loads by itself once the phone is online again', async () => {
    onlineManager.setOnline(false);
    let attempts = 0;
    const { observer, stop } = watch('resumes', () => {
      attempts += 1;
      return attempts === 1 ? offline() : Promise.resolve(['Math 1']);
    });
    await until(() => observer.getCurrentResult().isPaused);

    onlineManager.setOnline(true);
    // Mounting the client is what resumes paused queries; the provider does it.
    queryClient.mount();
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await until(() => observer.getCurrentResult().isSuccess);
    expect(loadError(observer.getCurrentResult())).toBeNull();
    queryClient.unmount();
    stop();
  });

  it('leaves the server’s own refusals and queries that have not started alone', () => {
    const refused = toApiError(403, { code: 'NOT_ENROLLED' });
    expect(loadError({ isError: true, error: refused, isPending: false, isPaused: false })).toBe(refused);
    expect(loadError({ isError: false, error: null, isPending: true, isPaused: false })).toBeNull();
  });
});

describe('screens', () => {
  const SRC = path.join(__dirname, '..', 'src');
  const files = fs
    .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => ({ file: f.split(path.sep).join('/'), text: fs.readFileSync(path.join(SRC, f), 'utf8') }));

  it('show an error instead of an empty list when a query is paused', () => {
    // Mutations are left out: nothing is waiting to be shown for them.
    const offenders = files.flatMap(({ file, text }) =>
      [...text.matchAll(/<(?:ErrorState|InlineError)\s+error=\{(\w+)\.error\}/g)]
        .filter((m) => !text.includes(`${m[1]}.mutate`))
        .map((m) => `${file}: ${m[1]}`)
    );
    expect(offenders).toEqual([]);
  });
});
