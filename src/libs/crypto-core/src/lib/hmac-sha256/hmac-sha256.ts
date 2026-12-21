import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

// Канонічна форма server_seed (01, крок 1): 32 байти як 64 hex-символи в нижньому регістрі
const SERVER_SEED_PATTERN = /^[0-9a-f]{64}$/;

// client_seed (01, крок 4): без ":" – інакше повідомлення "client_seed:nonce"
// можна було б прочитати двояко
const CLIENT_SEED_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**Вхідні дані для HMAC не відповідають формату з 01*/
export class HmacInputError extends Error {
  override readonly name = 'HmacInputError';
}

/**
 * HMAC-SHA256 за 01, крок 5: ключ – server_seed, повідомлення – "client_seed:nonce".
 * Повертає 32 байти, з яких далі беруться числа.
 */
export function hmacSha256(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  round = 0,
): Uint8Array {
  if (!SERVER_SEED_PATTERN.test(serverSeed)) {
    throw new HmacInputError('serverSeed must be 64 lowercase hex characters');
  }

  if (!CLIENT_SEED_PATTERN.test(clientSeed)) {
    throw new HmacInputError(
      'clientSeed must be 1-64 characters [A-Za-z0-9_-]',
    );
  }

  if (!Number.isSafeInteger(nonce) || nonce < 0) {
    throw new HmacInputError('nonce must be a non-negative safe integer');
  }

  if (!Number.isSafeInteger(round) || round < 0) {
    throw new HmacInputError('round must be a non-negative safe integer');
  }

  const message =
    round === 0 ? `${clientSeed}:${nonce}` : `${clientSeed}:${nonce}:${round}`;

  const key = utf8ToBytes(serverSeed);
  return hmac(sha256, key, utf8ToBytes(message));
}
