import {
  canonicalHash,
  certificationPayload,
  decodeBase64,
  decodeHex,
  sha256Utf8,
  verifyCertificate,
  verifyHash,
} from '@pfaas/crypto-core';
import { SERVER_SEED, SERVER_SEED_HASH } from '@pfaas/test-vectors';
import {
  InvalidKeyStoreInputError,
  KeyNotFoundError,
  SeedDecryptionError,
} from '../lib/errors';
import { ROOT_SIGNING_KEY_ID } from '../lib/key-ids';
import {
  type KeyProvisioningPort,
  type SeedCipherPort,
  type SigningPort,
} from '../lib/ports';

/** Те, що перевіряє контракт: три порти однієї реалізації та її root-ключ */
export interface KeyStoreUnderTest {
  readonly signing: SigningPort;
  readonly seedCipher: SeedCipherPort;
  readonly provisioning: KeyProvisioningPort;
  readonly rootPublicKey: Uint8Array;
}

const KEY_A = 'platform_A_signing_key_v1';
const KEY_B = 'platform_B_signing_key_v1';

/** Підпис перевіряє crypto-core – той самий код, що й у верифікатора користувача */
function isSignedBy(
  publicKeyHex: string,
  hash: Uint8Array,
  signature: string | undefined,
): boolean {
  const publicKey = decodeHex(publicKeyHex);
  const bytes = decodeBase64(signature ?? '');
  return (
    publicKey !== null && bytes !== null && verifyHash(publicKey, hash, bytes)
  );
}

/** Змінює один символ base64 у тілі шифротексту, префікс не чіпає */
function corrupt(ciphertext: string, offset: number): string {
  const index = ciphertext.lastIndexOf(':') + 1 + offset;
  const replacement = ciphertext[index] === 'A' ? 'B' : 'A';
  return ciphertext.slice(0, index) + replacement + ciphertext.slice(index + 1);
}

/**
 * Контракт портів сховища ключів: однаковий для всіх реалізацій.
 * InMemoryKeyStore проходить його в модульних тестах, Vault – в інтеграційних. Обидві проходять
 * ті самі тести, тож сервіси, перевірені на пам'яті, поводитимуться так само і з Vault
 */
export function describeKeyStoreContract(
  implementation: string,
  create: () => Promise<KeyStoreUnderTest>,
): void {
  describe(`Контракт сховища ключів: ${implementation}`, () => {
    let store: KeyStoreUnderTest;
    const hash = sha256Utf8('message');

    beforeAll(async () => {
      store = await create();
    });

    describe('createSigningKey', () => {
      it('повертає публічний ключ як у CertifiedKey: 64 hex-символи', async () => {
        const publicKey = await store.provisioning.createSigningKey(KEY_A);

        expect(publicKey).toMatch(/^[0-9a-f]{64}$/);
      });

      it('ідемпотентний: повтор повертає той самий ключ, а не новий', async () => {
        const first = await store.provisioning.createSigningKey(KEY_A);
        const signature = await store.signing.sign(KEY_A, hash);
        const second = await store.provisioning.createSigningKey(KEY_A);

        expect(second).toBe(first);
        expect(isSignedBy(second, hash, signature)).toBe(true);
      });

      it('різні keyId – різні ключі', async () => {
        const a = await store.provisioning.createSigningKey(KEY_A);
        const b = await store.provisioning.createSigningKey(KEY_B);

        expect(a).not.toBe(b);
      });

      it.each([
        ROOT_SIGNING_KEY_ID,
        'seed_encryption_key',
        'platform_A',
        'platform_A_signing_key_v0',
        'platform_A/config',
        'platform_A/../root_signing_key',
        'platform_A/../platform_B_signing_key_v1', // закінчення правильне, шлях – чужий
        `${KEY_A}\n`,
        '',
      ])('відхиляє %j: це не keyId ключа платформи', async (keyId) => {
        await expect(
          store.provisioning.createSigningKey(keyId),
        ).rejects.toBeInstanceOf(InvalidKeyStoreInputError);
      });
    });

    describe('sign', () => {
      it('підпис – 64 байти в base64 без префікса, його приймає crypto-core', async () => {
        const publicKey = await store.provisioning.createSigningKey(KEY_A);
        const signature = await store.signing.sign(KEY_A, hash);

        expect(decodeBase64(signature)).toHaveLength(64);
        expect(isSignedBy(publicKey, hash, signature)).toBe(true);
      });

      it('підпис одного ключа не підходить до іншого ключа й іншого хешу', async () => {
        const publicKeyA = await store.provisioning.createSigningKey(KEY_A);
        const publicKeyB = await store.provisioning.createSigningKey(KEY_B);
        const signature = await store.signing.sign(KEY_A, hash);

        expect(isSignedBy(publicKeyB, hash, signature)).toBe(false);
        expect(isSignedBy(publicKeyA, sha256Utf8('other'), signature)).toBe(
          false,
        );
      });

      it('root-ключ сертифікує ключ платформи, і верифікатор це підтверджує (07, 1.1)', async () => {
        const fields = {
          platformId: 'platform_A',
          public_key: await store.provisioning.createSigningKey(KEY_A),
          keyId: KEY_A,
          issuedAt: '2026-09-17T10:00:00.000Z',
          validUntil: '2027-09-17T10:00:00.000Z',
        };
        const root_signature = await store.signing.sign(
          ROOT_SIGNING_KEY_ID,
          canonicalHash(certificationPayload(fields)),
        );
        const certificate = {
          ...fields,
          root_signature,
          status: 'active' as const,
          revokedAt: null,
        };

        expect(verifyCertificate(certificate, store.rootPublicKey)).toBe(true);
        expect(
          verifyCertificate(
            { ...certificate, platformId: 'platform_B' },
            store.rootPublicKey,
          ),
        ).toBe(false);
      });

      it.each([0, 31, 33, 64])(
        'відхиляє хеш із %d байтів: потрібні рівно 32',
        async (length) => {
          await store.provisioning.createSigningKey(KEY_A);

          await expect(
            store.signing.sign(KEY_A, new Uint8Array(length)),
          ).rejects.toBeInstanceOf(InvalidKeyStoreInputError);
        },
      );

      it('невідомий ключ – KeyNotFoundError', async () => {
        await expect(
          store.signing.sign('platform_ghost_signing_key_v1', hash),
        ).rejects.toBeInstanceOf(KeyNotFoundError);
      });

      it.each([
        'seed_encryption_key',
        'platform_A/../root_signing_key',
        'platform_A/../platform_B_signing_key_v1',
      ])('відхиляє %j: цим не підписують', async (keyId) => {
        await expect(store.signing.sign(keyId, hash)).rejects.toBeInstanceOf(
          InvalidKeyStoreInputError,
        );
      });
    });

    describe('signBatch', () => {
      it('порядок підписів – порядок хешів', async () => {
        const publicKey = await store.provisioning.createSigningKey(KEY_A);
        const hashes = ['a', 'b', 'c', 'd', 'e'].map(sha256Utf8);
        const signatures = await store.signing.signBatch(KEY_A, hashes);

        expect(signatures).toHaveLength(hashes.length);
        // Матриця «хеш × підпис»: true лише на діагоналі
        expect(
          hashes.map((h) => signatures.map((s) => isSignedBy(publicKey, h, s))),
        ).toEqual(hashes.map((_, i) => hashes.map((_, j) => i === j)));
      });

      it('порожній пакет – порожній результат', async () => {
        await store.provisioning.createSigningKey(KEY_A);

        await expect(store.signing.signBatch(KEY_A, [])).resolves.toEqual([]);
      });

      it('один поганий хеш – помилка всього пакета', async () => {
        await store.provisioning.createSigningKey(KEY_A);

        await expect(
          store.signing.signBatch(KEY_A, [hash, new Uint8Array(31), hash]),
        ).rejects.toBeInstanceOf(InvalidKeyStoreInputError);
      });

      it('невідомий ключ – KeyNotFoundError', async () => {
        await expect(
          store.signing.signBatch('platform_ghost_signing_key_v1', [hash]),
        ).rejects.toBeInstanceOf(KeyNotFoundError);
      });
    });

    describe('encryptSeed / decryptSeed', () => {
      it('після розшифрування той самий seed: хеш збігається з комітментом (01)', async () => {
        const ciphertext = await store.seedCipher.encryptSeed(SERVER_SEED);
        const seed = (await store.seedCipher.decryptSeed(ciphertext)).toString(
          'utf8',
        );

        expect(seed).toBe(SERVER_SEED);
        expect(Buffer.from(sha256Utf8(seed)).toString('hex')).toBe(
          SERVER_SEED_HASH,
        );
      });

      it('шифротекст не містить seed і щоразу інший', async () => {
        const first = await store.seedCipher.encryptSeed(SERVER_SEED);
        const second = await store.seedCipher.encryptSeed(SERVER_SEED);

        expect(first).not.toContain(SERVER_SEED);
        expect(first).not.toBe(second); // інакше в БД було б видно однакові seed'и
      });

      it('кожне розшифрування – окремий буфер: fill(0) не псує інші', async () => {
        const ciphertext = await store.seedCipher.encryptSeed(SERVER_SEED);
        const first = await store.seedCipher.decryptSeed(ciphertext);
        const second = await store.seedCipher.decryptSeed(ciphertext);
        first.fill(0);

        expect(second.toString('utf8')).toBe(SERVER_SEED);
        await expect(store.seedCipher.decryptSeed(ciphertext)).resolves.toEqual(
          second,
        );
      });

      // Символ 0 – IV, 40 – тіло, 118 – тег (12 + 64 + 16 байтів = 124 символи base64)
      it.each([0, 40, 118])(
        'змінений символ %d шифротексту – SeedDecryptionError',
        async (offset) => {
          const ciphertext = await store.seedCipher.encryptSeed(SERVER_SEED);

          await expect(
            store.seedCipher.decryptSeed(corrupt(ciphertext, offset)),
          ).rejects.toBeInstanceOf(SeedDecryptionError);
        },
      );

      it.each(['', 'garbage', SERVER_SEED])(
        'не шифротекст (%j) – SeedDecryptionError',
        async (text) => {
          await expect(
            store.seedCipher.decryptSeed(text),
          ).rejects.toBeInstanceOf(SeedDecryptionError);
        },
      );

      it.each([
        ['верхній регістр', SERVER_SEED.toUpperCase()],
        ['63 символи', SERVER_SEED.slice(1)],
        ['зайвий перенос рядка', `${SERVER_SEED}\n`],
      ])('відхиляє seed: %s, і не показує його в помилці', async (_, seed) => {
        const error: unknown = await store.seedCipher
          .encryptSeed(seed)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(InvalidKeyStoreInputError);
        expect(String(error)).not.toContain(seed.trim());
      });
    });
  });
}
