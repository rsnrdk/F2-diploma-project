import {
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';
import {
  KeyNotFoundError,
  KeyStoreUnavailableError,
  SeedDecryptionError,
} from '../lib/errors';
import {
  assertPlatformSigningKeyId,
  assertSigningKeyId,
  ROOT_SIGNING_KEY_ID,
} from '../lib/key-ids';
import { assertHash, assertServerSeed } from '../lib/input';
import {
  type KeyProvisioningPort,
  type KeyStoreHealth,
  type SeedCipherPort,
  type SigningPort,
} from '../lib/ports';

interface SigningKey {
  readonly privateKey: KeyObject;
  readonly publicKeyHex: string;
}

const CIPHER = 'aes-256-gcm'; // той самий алгоритм, що й seed_encryption_key у Vault (10 §3)
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Не "vault:v1:": якщо такий рядок колись опиниться в справжній базі, його одразу видно
const CIPHERTEXT_PREFIX = 'memory:v1:';

/**
 * Сховище ключів у пам'яті процесу – ЛИШЕ для тестів.
 *
 * Після перезапуску ключі зникають, а в двох процесів вони різні: onboarding-service
 * створив би ключ, якого core-api не бачить. Тому для запуску сервісів воно не годиться,
 * там потрібен Vault (хоча б у dev-режимі).
 */
export class InMemoryKeyStore
  implements SigningPort, SeedCipherPort, KeyProvisioningPort, KeyStoreHealth
{
  /** true – кожен виклик падає, ніби Vault недоступний: так тестуються 503 і ROLLBACK */
  unavailable = false;

  /** Публічна частина root-ключа, 32 байти. У Vault root-ключ створює скрипт (10 §5) */
  readonly rootPublicKey: Uint8Array;

  // # – справжня приватність JavaScript: ключів не видно ні ззовні, ні в console.log
  readonly #signingKeys = new Map<string, SigningKey>();
  readonly #seedKey = randomBytes(32);

  constructor() {
    const root = generateSigningKey();
    this.#signingKeys.set(ROOT_SIGNING_KEY_ID, root);
    this.rootPublicKey = Buffer.from(root.publicKeyHex, 'hex');
  }

  async createSigningKey(keyId: string): Promise<string> {
    this.#assertAvailable();
    assertPlatformSigningKeyId(keyId);

    const key = this.#signingKeys.get(keyId) ?? generateSigningKey();
    this.#signingKeys.set(keyId, key);
    return key.publicKeyHex;
  }

  async sign(keyId: string, hash: Uint8Array): Promise<string> {
    const [signature] = await this.signBatch(keyId, [hash]);
    return signature as string; // один хеш – рівно один підпис
  }

  async signBatch(
    keyId: string,
    hashes: readonly Uint8Array[],
  ): Promise<string[]> {
    this.#assertAvailable();
    assertSigningKeyId(keyId);
    hashes.forEach(assertHash); // спершу перевірити всі, потім підписувати

    const key = this.#signingKeys.get(keyId);
    if (key === undefined) {
      throw new KeyNotFoundError(`no signing key ${keyId}`);
    }

    // null: Ed25519 хешує сам (SHA-512 усередині), окремий алгоритм не вказується
    return hashes.map((hash) =>
      sign(null, hash, key.privateKey).toString('base64'),
    );
  }

  async encryptSeed(serverSeed: string): Promise<string> {
    this.#assertAvailable();
    assertServerSeed(serverSeed);

    // Новий випадковий IV щоразу: повтор IV з тим самим ключем ламає AES-GCM
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(CIPHER, this.#seedKey, iv);
    const body = Buffer.concat([
      cipher.update(serverSeed, 'utf8'),
      cipher.final(),
    ]);
    const sealed = Buffer.concat([iv, body, cipher.getAuthTag()]);
    return CIPHERTEXT_PREFIX + sealed.toString('base64');
  }

  async decryptSeed(ciphertext: string): Promise<Buffer> {
    this.#assertAvailable();

    try {
      return this.#open(ciphertext);
    } catch {
      // Причину не уточнюємо: для коду вище будь-який збій означає пошкоджені дані
      throw new SeedDecryptionError('server seed ciphertext is corrupted');
    }
  }

  async isHealthy(): Promise<boolean> {
    return !this.unavailable;
  }

  #open(ciphertext: string): Buffer {
    if (!ciphertext.startsWith(CIPHERTEXT_PREFIX)) {
      throw new Error('unknown ciphertext format');
    }

    const sealed = Buffer.from(
      ciphertext.slice(CIPHERTEXT_PREFIX.length),
      'base64',
    );
    const decipher = createDecipheriv(
      CIPHER,
      this.#seedKey,
      sealed.subarray(0, IV_BYTES),
      { authTagLength: TAG_BYTES }, // інакше Node прийняв би й обрізаний тег
    );
    decipher.setAuthTag(sealed.subarray(-TAG_BYTES));

    const opened = decipher.update(sealed.subarray(IV_BYTES, -TAG_BYTES));
    decipher.final(); // тут звіряється тег: змінено хоч один біт – помилка
    return opened;
  }

  #assertAvailable(): void {
    if (this.unavailable) {
      throw new KeyStoreUnavailableError('key store is unavailable');
    }
  }
}

function generateSigningKey(): SigningKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // JWK – найпростіший спосіб дістати сирі 32 байти: поле x у base64url
  const { x } = publicKey.export({ format: 'jwk' });
  return {
    privateKey,
    publicKeyHex: Buffer.from(x as string, 'base64url').toString('hex'),
  };
}
