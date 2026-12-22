import { createHash, randomBytes } from 'node:crypto';

const PREFIX = 'pfaas_'; // за ним ключ упізнають сканери секретів і люди
const SECRET_BYTES = 32;

// 32 байти в base64url – рівно 43 символи
const API_KEY_PATTERN = /^pfaas_[A-Za-z0-9_-]{43}$/;

/** Новий API-ключ. Показується платформі один раз і ніде не зберігається (роадмап §9) */
export function generateApiKey(): string {
  return PREFIX + randomBytes(SECRET_BYTES).toString('base64url');
}

/**
 * Значення api_keys.key_hash: SHA-256, 64 hex-символи. null – рядок не схожий на наш ключ.
 *
 * Звичайний SHA-256, а не bcrypt: у ключі 256 біт випадковості, перебирати їх марно.
 * Зате хеш завжди однаковий, тож ключ шукається в базі за індексом
 */
export function hashApiKey(apiKey: string): string | null {
  if (!API_KEY_PATTERN.test(apiKey)) {
    return null;
  }
  return createHash('sha256').update(apiKey, 'utf8').digest('hex');
}
