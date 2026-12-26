/**
 * Android announces one second display several times. Every announcement used
 * to be sent to the server as a capture attempt, and three attempts end the
 * lesson, so a display that flashed up for a moment stopped it (2026-12-25).
 */
describe('second display', () => {
  it('is reported once per connection, however often the system announces it', async () => {
    const post = jest.fn(async (..._args: unknown[]) => ({}));
    let announce: (e: { external: boolean }) => void = () => undefined;
    const seen: (string | undefined)[] = [];
    let blocked: string | null | undefined;

    await jest.isolateModulesAsync(async () => {
      jest.doMock('@/api/client', () => ({ api: { post } }));
      jest.doMock('@modules/content-protection', () => ({
        ...jest.requireActual('@modules/content-protection/src/index.web.ts'),
        capabilities: { isSupported: true, platform: 'android', supportsSecureSurface: true },
        setSecureFlag: jest.fn(async (enabled: boolean) => enabled),
        addExternalDisplayListener: (fn: typeof announce) => {
          announce = fn;
          return { remove() {} };
        },
      }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { contentProtection } = require('@/services/content-protection');
      await contentProtection.initialize();
      contentProtection.subscribe((_s: unknown, threat?: string) => seen.push(threat));

      for (let i = 0; i < 4; i++) announce({ external: true });
      blocked = contentProtection.blockReason();
      announce({ external: false });
      announce({ external: false });
      announce({ external: true });
    });

    expect(blocked).toBe('external-display');
    expect(seen).toHaveLength(3); // on, off, on
    const reports = post.mock.calls.filter(
      ([, body]) => (body as { threat?: string }).threat === 'EXTERNAL_DISPLAY'
    );
    expect(reports).toHaveLength(2);
  });
});
