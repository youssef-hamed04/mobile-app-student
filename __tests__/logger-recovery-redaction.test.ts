import { redact } from '@/services/logger';

describe('authentication log redaction', () => {
  it('removes recovery credentials and auth headers regardless of header case', () => {
    expect(redact({
      recoverySeed: 'fixture-seed',
      recoveryOperation: 'fixture-operation',
      headers: {
        'X-Refresh-Recovery-Proof': 'fixture-proof',
        Authorization: 'fixture-access',
      },
      status: 503,
    })).toEqual({
      recoverySeed: '«redacted»',
      recoveryOperation: '«redacted»',
      headers: {
        'X-Refresh-Recovery-Proof': '«redacted»',
        Authorization: '«redacted»',
      },
      status: 503,
    });
  });

  it('omits deep objects rather than passing their unsanitized data to a sink', () => {
    const details = { a: { b: { c: { d: { e: { refreshToken: 'fixture-token' } } } } } };
    expect(JSON.stringify(redact(details))).not.toContain('fixture-token');
  });
});
