import { createHash, createPublicKey, verify } from 'node:crypto';
import type * as NodeCrypto from 'node:crypto';

import { createRefreshKey, createRefreshProof } from '@/api/refresh-proof';

jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual<typeof NodeCrypto>('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_algorithm: string, value: string) =>
      crypto.createHash('sha256').update(value).digest('hex'),
    getRandomBytesAsync: async (length: number) => Uint8Array.from(crypto.randomBytes(length)),
  };
});

it('produces fresh Ed25519 proofs that Node can validate for a durable operation', async () => {
  const token = 'synthetic refresh credential';
  const operation = 'f'.repeat(32);
  const { seed, publicKey } = await createRefreshKey();
  const first = await createRefreshProof(seed, token, operation);
  const retry = await createRefreshProof(seed, token, operation);
  const key = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey, 'hex').toString('base64url') },
    format: 'jwk',
  });
  const hash = createHash('sha256').update(token).digest('hex');
  expect(first.split('.')[1]).not.toBe(retry.split('.')[1]);
  for (const proof of [first, retry]) {
    const [id, nonce, at, signature] = proof.split('.');
    expect(id).toBe(operation);
    const message = ['student-center:refresh:v1', hash, id, nonce, at].join('\n');
    expect(verify(null, Buffer.from(message), key, Buffer.from(signature ?? '', 'hex'))).toBe(true);
  }
});
