import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  canonicalJson,
  type JsonValue,
} from '../canonical-json/canonical-json';

/** SHA256 від байтів UTF-8 рядка */
export function sha256Utf8(text: string): Uint8Array {
  return sha256(utf8ToBytes(text));
}

/** SHA256 канонічного JSON - 32 сирі байти. Саме їх підписує Ed25519 */
export function canonicalHash(value: JsonValue): Uint8Array {
  return sha256Utf8(canonicalJson(value));
}

/** SHA256 канонічного JSON - 64 hex-символи в нижньому регістрі */
export function canonicalHashHex(value: JsonValue): string {
  return bytesToHex(canonicalHash(value));
}
