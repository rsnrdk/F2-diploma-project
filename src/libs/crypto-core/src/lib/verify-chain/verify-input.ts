import { integerField, type JsonObject } from '../adapters/adapter';
import { type JsonValue } from '../canonical-json/canonical-json';
import { parseUtcMillis } from '../verifier/utc-time';

/**
 * Усе, що потрібно для перевірки однієї операції (07 §1–3).
 * Дані – сирий JSON із публічного реєстру: йому не довіряємо, кожне поле перевіряють читачі нижче
 */
export interface VerifyInput {
  /** Якір довіри: вшитий у верифікатор, а НЕ завантажений із сервера (07 §2) */
  readonly rootPublicKey: Uint8Array;
  /** GET /plays/{playId}: { payload, signature, keyId } */
  readonly play: JsonObject;
  /** GET /keys/{keyId} для кожного keyId у даних (операції, таблиця, комітмент, reveal) */
  readonly keys: readonly JsonObject[];
  /** GET /prize-tables/{prizeTableId}: конфігурація з table_hash, table_signature, keyId */
  readonly config: JsonObject;
  /** GET /seed-pairs/{seedPairId}: поля пари, commitment і (після reveal) revealRecord */
  readonly seedPair: JsonObject;
  /** GET /seed-pairs/{seedPairId}/plays, усі сторінки – для перевірки 9 */
  readonly plays: readonly JsonObject[];
  /** Що показала користувачеві платформа (07 §3), необов'язково */
  readonly claimedPrizeId?: string;
}

/** Підписаний запис реєстру: Play, комітмент пари, RevealRecord */
export interface SignedRecord {
  readonly payload: JsonObject;
  /** base64, 64 байти */
  readonly signature: string;
  readonly keyId: string;
}

/** Перевірка не пройшла; message – причина для відповіді /verify (07 §6, поле reason) */
export class CheckFailure extends Error {
  override readonly name = 'CheckFailure';
}

export function fail(reason: string): never {
  throw new CheckFailure(reason);
}

export function stringOf(source: JsonObject, key: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${key} must be a non-empty string`);
  }
  return value;
}

/** Рядок або null: contextHash, prizeId */
export function nullableStringOf(
  source: JsonObject,
  key: string,
): string | null {
  return source[key] === null ? null : stringOf(source, key);
}

/** Ціле число >= 0: nonce, totalRolls */
export function integerOf(source: JsonObject, key: string): number {
  return integerField(source, key, 0, Number.MAX_SAFE_INTEGER, CheckFailure);
}

export function objectOf(source: JsonObject, key: string): JsonObject {
  const value = source[key];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${key} must be an object`);
  }
  return value;
}

/** Будь-яке JSON-значення, лише б воно було: result (число або масив) */
export function valueOf(source: JsonObject, key: string): JsonValue {
  const value = source[key];
  if (value === undefined) {
    fail(`${key} is missing`);
  }
  return value;
}

/** Час у мілісекундах; формат – рівно toISOString() (02, правило 4) */
export function timeOf(source: JsonObject, key: string): number {
  const millis = parseUtcMillis(stringOf(source, key));
  if (millis === null) {
    fail(`${key} must be UTC ISO-8601 with milliseconds`);
  }
  return millis;
}

export function signedRecordOf(raw: JsonObject): SignedRecord {
  return {
    payload: objectOf(raw, 'payload'),
    signature: stringOf(raw, 'signature'),
    keyId: stringOf(raw, 'keyId'),
  };
}
