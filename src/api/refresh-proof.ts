import { bytesToHex, hexToBytes } from '@noble/curves/abstract/utils';
import { ed25519 } from '@noble/curves/ed25519';
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto';

export const generateRefreshOperation = async (): Promise<string> => bytesToHex(await getRandomBytesAsync(16));

export async function createRefreshKey(): Promise<{ seed: string; publicKey: string }> {
  const seed = await getRandomBytesAsync(32);
  return { seed: bytesToHex(seed), publicKey: bytesToHex(ed25519.getPublicKey(seed)) };
}

export async function createRefreshProof(seed: string, token: string, operation: string): Promise<string> {
  const nonce = await generateRefreshOperation();
  const time = Math.floor(Date.now() / 1000);
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
  const message = ['student-center:refresh:v1', hash, operation, nonce, time].join('\n');
  const signature = ed25519.sign(Uint8Array.from(message, (char) => char.charCodeAt(0)), hexToBytes(seed));
  return [operation, nonce, time, bytesToHex(signature)].join('.');
}
