import { bytesToHex, hexToBytes } from '@noble/curves/abstract/utils';
import { ed25519 } from '@noble/curves/ed25519';
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto';

export const generateRefreshOperation = async (): Promise<string> => bytesToHex(await getRandomBytesAsync(16));

export async function createRefreshKey(): Promise<{ seed: string; publicKey: string }> {
  const seed = await getRandomBytesAsync(32);
  return { seed: bytesToHex(seed), publicKey: bytesToHex(ed25519.getPublicKey(seed)) };
}

/**
 * Server time minus phone time. The server accepts a proof for 30 s either
 * way, and plenty of phones are further out than that.
 *
 * Learned only from the API's own refusal of a proof, never from a `Date`
 * header, which a proxy or cache may have written. Kept in memory: after a
 * restart, a phone with a wrong clock spends one extra request learning it.
 */
let serverClockOffsetMs = 0;

export function resetServerClock(): void {
  serverClockOffsetMs = 0;
}

/** `sentAt` and `receivedAt` are phone time; the answer is placed midway. */
export function learnServerClock(timestamp: unknown, sentAt: number, receivedAt: number): void {
  const serverTime = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  if (Number.isFinite(serverTime)) serverClockOffsetMs = serverTime - (sentAt + receivedAt) / 2;
}

export async function createRefreshProof(seed: string, token: string, operation: string): Promise<string> {
  const nonce = await generateRefreshOperation();
  const time = Math.floor((Date.now() + serverClockOffsetMs) / 1000);
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
  const message = ['student-center:refresh:v1', hash, operation, nonce, time].join('\n');
  const signature = ed25519.sign(Uint8Array.from(message, (char) => char.charCodeAt(0)), hexToBytes(seed));
  return [operation, nonce, time, bytesToHex(signature)].join('.');
}
