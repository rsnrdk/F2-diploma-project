import {
  KeyNotFoundError,
  KeyStoreUnavailableError,
  SeedDecryptionError,
} from '../errors';
import { assertHash, assertServerSeed } from '../input';
import { assertPlatformSigningKeyId, assertSigningKeyId } from '../key-ids';
import {
  type KeyProvisioningPort,
  type KeyStoreHealth,
  type SeedCipherPort,
  type SigningPort,
} from '../ports';
import { type VaultClient } from './vault-client';

const SEED_KEY = 'seed_encryption_key';

/**
 * Завжди перша версія ключа. Для верифікатора новий ключ – це новий keyId із новим
 * сертифікатом (10 §7). Якщо хтось виконає rotate всередині Vault, без цього поля підписи
 * пішли б версією 2, а сертифікат лишився б на версію 1: /verify показав би FAILED
 */
const SIGNING_KEY_VERSION = 1;

// Префікс Vault відкидаємо (10 §6). 86 символів і "==" – рівно 64 байти
const SIGNATURE_PATTERN = /^vault:v1:([A-Za-z0-9+/]{86}==)$/;
const CIPHERTEXT_PATTERN = /^vault:v[1-9][0-9]*:[A-Za-z0-9+/]+=*$/;

/** Порти сховища ключів поверх Vault Transit (10 §6) */
export class VaultKeyStore
  implements SigningPort, SeedCipherPort, KeyProvisioningPort, KeyStoreHealth
{
  constructor(private readonly vault: VaultClient) {}

  async sign(keyId: string, hash: Uint8Array): Promise<string> {
    const [signature] = await this.signBatch(keyId, [hash]);
    return signature as string; // один хеш – рівно один підпис
  }

  async signBatch(
    keyId: string,
    hashes: readonly Uint8Array[],
  ): Promise<string[]> {
    assertSigningKeyId(keyId);
    hashes.forEach(assertHash);
    if (hashes.length === 0) {
      return []; // порожній пакет Vault відхиляє з 400
    }

    const { status, data, errors } = await this.vault.request(
      'POST',
      `transit/sign/${keyId}`,
      {
        key_version: SIGNING_KEY_VERSION,
        batch_input: hashes.map((hash) => ({ input: toBase64(hash) })),
      },
    );
    assertKeyExists(keyId, errors);

    // Помилку в окремому елементі Vault повертає зі статусом 200, просто без signature.
    // Тому рахуємо підписи: усе або нічого
    const results = (data['batch_results'] ?? []) as { signature?: string }[];
    const signatures = results.flatMap(
      ({ signature }) => SIGNATURE_PATTERN.exec(signature ?? '')?.[1] ?? [],
    );
    if (signatures.length !== hashes.length) {
      throw unexpectedReply('sign', status);
    }
    return signatures;
  }

  async encryptSeed(serverSeed: string): Promise<string> {
    assertServerSeed(serverSeed);

    const { status, data } = await this.vault.request(
      'POST',
      `transit/encrypt/${SEED_KEY}`,
      { plaintext: toBase64(Buffer.from(serverSeed, 'utf8')) },
    );
    const ciphertext = data['ciphertext'];
    if (
      typeof ciphertext !== 'string' ||
      !CIPHERTEXT_PATTERN.test(ciphertext)
    ) {
      throw unexpectedReply('encrypt', status);
    }
    return ciphertext;
  }

  async decryptSeed(ciphertext: string): Promise<Buffer> {
    const { status, data, errors } = await this.vault.request(
      'POST',
      `transit/decrypt/${SEED_KEY}`,
      { ciphertext },
    );
    assertKeyExists(SEED_KEY, errors);
    if (status === 400) {
      throw new SeedDecryptionError('server seed ciphertext is corrupted');
    }

    const plaintext = data['plaintext'];
    if (typeof plaintext !== 'string' || plaintext === '') {
      throw unexpectedReply('decrypt', status);
    }
    // fill(0) затре буфер, але не рядок plaintext: рядки JavaScript незмінні, його прибере
    // збирач сміття. Тож fill(0) скорочує життя seed'а в пам'яті, а не гарантує нуль копій
    return Buffer.from(plaintext, 'base64');
  }

  async createSigningKey(keyId: string): Promise<string> {
    assertPlatformSigningKeyId(keyId);

    // Якщо ключ уже є, Vault нічого не змінює. exportable, allow_plaintext_backup
    // і deletion_allowed за замовчуванням false, як того вимагає 10 §3
    const path = `transit/keys/${keyId}`;
    await this.vault.request('POST', path, { type: 'ed25519' });
    const { status, data } = await this.vault.request('GET', path);

    const versions = (data['keys'] ?? {}) as Record<
      number,
      { public_key?: string }
    >;
    const publicKey = Buffer.from(
      versions[SIGNING_KEY_VERSION]?.public_key ?? '',
      'base64',
    );
    if (publicKey.length !== 32) {
      throw unexpectedReply('read key', status);
    }
    return publicKey.toString('hex');
  }

  isHealthy(): Promise<boolean> {
    return this.vault.isHealthy();
  }
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/** Окремого коду для цього Vault не має: 400 і текст, той самий, що й для інших помилок */
function assertKeyExists(keyId: string, errors: readonly string[]): void {
  if (errors.some((error) => error.includes('key not found'))) {
    throw new KeyNotFoundError(`no key ${keyId} in Vault`);
  }
}

/** Без тіла відповіді: у ньому може бути seed */
function unexpectedReply(
  operation: string,
  status: number,
): KeyStoreUnavailableError {
  return new KeyStoreUnavailableError(
    `Vault gave an unexpected answer to ${operation} (${status})`,
  );
}
