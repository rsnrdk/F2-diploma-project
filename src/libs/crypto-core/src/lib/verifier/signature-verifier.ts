import { ed25519 } from '@noble/curves/ed25519.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { type JsonObject } from '../adapters/adapter';
import { canonicalHash } from '../hashing/hashing';

/** hex-рядок → байти; null, якщо це не hex. Довжину перевіряє verifyHash. */
export function decodeHex(hex: string): Uint8Array | null {
  try {
    return hexToBytes(hex);
  } catch {
    return null;
  }
}

/** base64-рядок → байти; null, якщо це не base64. Довжину перевіряє verifyHash. */
export function decodeBase64(text: string): Uint8Array | null {
  try {
    return base64.decode(text);
  } catch {
    return null;
  }
}

/**
 * Ed25519-підпис над 32-байтним хешем (02, правило 2). Будь-яке сміття → false.
 * Ключ не 32 байти, підпис не 64, не Uint8Array – noble кидає помилку, catch → false.
 */
export function verifyHash(
  publicKey: Uint8Array,
  hash: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    // noble приймає повідомлення будь-якої довжини,
    // а PFaaS підписує лише 32 байти SHA-256 – інші відкидаємо самі
    if (hash.length !== 32) {
      return false;
    }

    // strict: RFC 8032 / FIPS 186-5 без поблажок ZIP-215 (див. тест про нульову точку)
    return ed25519.verify(signature, hash, publicKey, { zip215: false });
  } catch {
    return false;
  }
}

export function verifySignedObject(
  publicKey: Uint8Array,
  object: JsonObject,
  signature: Uint8Array,
): boolean {
  let hash: Uint8Array;
  try {
    hash = canonicalHash(object);
  } catch {
    return false; // напр. самотній сурогат: PFaaS такого не підписав би
  }

  return verifyHash(publicKey, hash, signature);
}
