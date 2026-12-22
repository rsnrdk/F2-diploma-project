import { InvalidKeyStoreInputError } from './errors';

const HASH_BYTES = 32;

// Канонічна форма server_seed (01, крок 1)
const SERVER_SEED_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Підписуються лише 32 сирі байти SHA-256 (02, правило 2). Найчастіша помилка – передати
 * hex-рядок хешу як байти: їх 64, підпис вийшов би «правильний», але не пройшов би /verify
 */
export function assertHash(hash: Uint8Array): void {
  if (hash.length !== HASH_BYTES) {
    throw new InvalidKeyStoreInputError(
      `hash must be ${HASH_BYTES} raw bytes, got ${hash.length}`,
    );
  }
}

/** Повідомлення навмисно без самого значення: помилки потрапляють у лог */
export function assertServerSeed(serverSeed: string): void {
  if (!SERVER_SEED_PATTERN.test(serverSeed)) {
    throw new InvalidKeyStoreInputError(
      'serverSeed must be 64 lowercase hex characters',
    );
  }
}
