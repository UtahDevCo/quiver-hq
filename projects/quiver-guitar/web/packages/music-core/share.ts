import type { SongAST } from './types.ts';

export interface EncryptedSharePayload {
  ciphertext: string;
  iv: string;
  keyFragment: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is not available in this environment.');
  }
  return subtle;
}

/**
 * Returns the transcription alone. The upload it came from, the backing recording and the
 * file names that identify them never leave the owner's account. Mirrors SongAST.ForSharing
 * on the server, which cannot check an encrypted payload.
 */
export function sanitizeSongForShare(song: SongAST): SongAST {
  const shared = structuredClone(song) as SongAST & Record<string, unknown>;
  delete shared.source;
  delete shared.sourceDocument;
  delete shared.transcriptionUsage;
  for (const key of Object.keys(shared)) {
    if (key.startsWith('_') || key.startsWith('local') || key === 'privateNotes') {
      delete shared[key];
    }
  }
  return shared as SongAST;
}

/**
 * Encrypts a SongAST using Web Crypto AES-GCM 256-bit encryption.
 * Returns base64url-encoded `ciphertext`, `iv`, and `keyFragment` (intended for URL `#key=...`).
 */
export async function encryptSharePayload(song: SongAST): Promise<EncryptedSharePayload> {
  const subtle = getSubtleCrypto();
  const key = await subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );

  const ivBuffer = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuffer);
  globalThis.crypto.getRandomValues(iv);

  const encoded = new TextEncoder().encode(JSON.stringify(song));
  const encryptedBuffer = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const rawKeyBuffer = await subtle.exportKey('raw', key);

  return {
    ciphertext: bytesToBase64Url(new Uint8Array(encryptedBuffer)),
    iv: bytesToBase64Url(iv),
    keyFragment: bytesToBase64Url(new Uint8Array(rawKeyBuffer)),
  };
}

/**
 * Decrypts a base64url-encoded AES-GCM 256-bit payload back into a SongAST.
 */
export async function decryptSharePayload(
  ciphertext: string,
  iv: string,
  keyFragment: string,
): Promise<SongAST> {
  const subtle = getSubtleCrypto();
  const keyBytes = base64UrlToBytes(keyFragment);
  const ivBytes = base64UrlToBytes(iv);
  const cipherBytes = base64UrlToBytes(ciphertext);

  const key = await subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );

  const decryptedBuffer = await subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, key, cipherBytes);
  const json = new TextDecoder().decode(decryptedBuffer);
  return JSON.parse(json) as SongAST;
}
