import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  decodeBase64,
  decodeHex,
  sha256Utf8,
  verifyHash,
} from '@pfaas/crypto-core';
import { SERVER_SEED } from '@pfaas/test-vectors';
import {
  describeKeyStoreContract,
  type KeyStoreUnderTest,
} from '../../testing/key-store.contract';
import { startVault, type VaultTestServer } from '../../testing/vault-server';
import { KeyStoreUnavailableError } from '../errors';
import { ROOT_SIGNING_KEY_ID } from '../key-ids';
import {
  KeyProvisioningPort,
  KeyStoreHealth,
  SeedCipherPort,
  SigningPort,
} from '../ports';
import { VaultClient } from './vault-client';
import { type VaultService } from './vault-config';
import { VaultKeyStore } from './vault-key-store';
import { VaultModule } from './vault.module';

const KEY = 'platform_A_signing_key_v1';
const hash = sha256Utf8('message');

let vault: VaultTestServer;
let coreApi: VaultKeyStore;
let onboarding: VaultKeyStore;
const clients: VaultClient[] = [];

async function connectAs(service: VaultService): Promise<VaultKeyStore> {
  const client = new VaultClient(await vault.configFor(service));
  clients.push(client);
  await client.connect();
  return new VaultKeyStore(client);
}

const isValid = (publicKey: string, h: Uint8Array, signature?: string) =>
  verifyHash(
    decodeHex(publicKey) as Uint8Array,
    h,
    decodeBase64(signature ?? '') as Uint8Array,
  );

beforeAll(async () => {
  Logger.overrideLogger(false);
  vault = await startVault();
  [coreApi, onboarding] = await Promise.all([
    connectAs('core-api'),
    connectAs('onboarding-service'),
  ]);
}, 180_000);

afterAll(async () => {
  clients.forEach((client) => client.onApplicationShutdown());
  await vault?.stop();
}, 60_000);

// Кожну операцію виконує той сервіс, якому її дозволяє 10 §8. Отже, контракт заодно
// доводить, що прав у політиках вистачає
describeKeyStoreContract(
  'Vault Transit під політиками сервісів',
  async (): Promise<KeyStoreUnderTest> => {
    const signerFor = (keyId: string) =>
      keyId === ROOT_SIGNING_KEY_ID ? onboarding : coreApi;
    return {
      signing: {
        sign: (keyId, h) => signerFor(keyId).sign(keyId, h),
        signBatch: (keyId, hs) => signerFor(keyId).signBatch(keyId, hs),
      },
      seedCipher: coreApi,
      provisioning: onboarding,
      rootPublicKey: vault.rootPublicKey,
    };
  },
);

describe('Vault Transit', () => {
  describe('чужі операції заборонено (10 §8)', () => {
    it.each<[string, () => Promise<unknown>]>([
      [
        'core-api не підписує root-ключем',
        () => coreApi.sign(ROOT_SIGNING_KEY_ID, hash),
      ],
      [
        'core-api не створює ключів',
        () => coreApi.createSigningKey('platform_X_signing_key_v1'),
      ],
      [
        'onboarding-service не підписує ключем платформи',
        async () => {
          await onboarding.createSigningKey(KEY);
          return onboarding.sign(KEY, hash);
        },
      ],
      [
        'onboarding-service не розшифровує seed',
        async () =>
          onboarding.decryptSeed(await coreApi.encryptSeed(SERVER_SEED)),
      ],
    ])('%s', async (_, operation) => {
      await expect(operation()).rejects.toThrow('check the policy');
    });
  });

  it('пакет із 500 хешів: усі підписи правильні й на своїх місцях', async () => {
    const publicKey = await onboarding.createSigningKey(KEY);
    const hashes = Array.from({ length: 500 }, (_, i) => sha256Utf8(`${i}`));
    const signatures = await coreApi.signBatch(KEY, hashes);

    expect(signatures).toHaveLength(500);
    expect(hashes.every((h, i) => isValid(publicKey, h, signatures[i]))).toBe(
      true,
    );
  });

  it('rotate усередині Vault нічого не змінює: підпис і ключ – версії 1 (10 §7)', async () => {
    const keyId = 'platform_rotated_signing_key_v1';
    const publicKey = await onboarding.createSigningKey(keyId);
    await vault.asRoot('POST', `transit/keys/${keyId}/rotate`);

    const signature = await coreApi.sign(keyId, hash);
    expect(isValid(publicKey, hash, signature)).toBe(true);
    await expect(onboarding.createSigningKey(keyId)).resolves.toBe(publicKey);
  });

  it('після ротації ключа seed старі шифротексти читаються (10 §7)', async () => {
    const before = await coreApi.encryptSeed(SERVER_SEED);
    await vault.asRoot('POST', 'transit/keys/seed_encryption_key/rotate');
    const after = await coreApi.encryptSeed(SERVER_SEED);

    expect([before.split(':')[1], after.split(':')[1]]).toEqual(['v1', 'v2']);
    for (const ciphertext of [before, after]) {
      expect((await coreApi.decryptSeed(ciphertext)).toString()).toBe(
        SERVER_SEED,
      );
    }
  });

  it('створені ключі не можна ні вивантажити, ні видалити (10 §3)', async () => {
    await onboarding.createSigningKey(KEY);

    await expect(
      vault.asRoot('GET', `transit/keys/${KEY}`),
    ).resolves.toMatchObject({
      type: 'ed25519',
      exportable: false,
      allow_plaintext_backup: false,
      deletion_allowed: false,
    });
  });

  it('Vault відкликав токени: запити проходять, ніби нічого не сталося', async () => {
    await onboarding.createSigningKey(KEY);
    await sleep(1_100); // щойно отриманий токен клієнт не змінює
    await vault.asRoot('POST', 'sys/leases/revoke-prefix/auth/approle/login');

    const signatures = await Promise.all(
      Array.from({ length: 20 }, () => coreApi.sign(KEY, hash)),
    );
    expect(new Set(signatures).size).toBe(1); // Ed25519 детермінований
  });

  it('хибний secret_id однієї репліки не блокує роль для інших', async () => {
    const config = await vault.configFor('core-api');
    const broken = new VaultClient({ ...config, secretId: randomUUID() });
    clients.push(broken);
    await broken.connect();
    for (let i = 0; i < 20; i += 1) {
      await expect(broken.request('GET', 'x')).rejects.toBeInstanceOf(
        KeyStoreUnavailableError,
      );
    }

    const healthy = new VaultClient(config);
    clients.push(healthy);
    await healthy.connect();
    await expect(healthy.isHealthy()).resolves.toBe(true);
  });

  it('запечатаний Vault – не готовий і 503, після розпечатування працює без перезапуску', async () => {
    await onboarding.createSigningKey(KEY);
    await expect(coreApi.isHealthy()).resolves.toBe(true);

    await vault.asRoot('POST', 'sys/seal');
    await expect(coreApi.isHealthy()).resolves.toBe(false);
    await expect(coreApi.sign(KEY, hash)).rejects.toBeInstanceOf(
      KeyStoreUnavailableError,
    );

    await vault.unseal();
    await expect(coreApi.isHealthy()).resolves.toBe(true);
    await expect(coreApi.sign(KEY, hash)).resolves.toHaveLength(88);
  });
});

describe('VaultModule', () => {
  const start = async (service: VaultService, prefix: string) => {
    const config = await vault.configFor(service);
    Object.assign(process.env, {
      VAULT_ADDR: config.address,
      [`${prefix}_VAULT_ROLE_ID`]: config.roleId,
      [`${prefix}_VAULT_SECRET_ID`]: config.secretId,
    });
    return Test.createTestingModule({
      imports: [VaultModule.forRoot(service)],
    }).compile();
  };

  it('core-api отримує підпис і шифрування seed, але не створення ключів', async () => {
    const app = await start('core-api', 'CORE_API');
    // Готовий одразу після старту, ще до першого запиту
    await expect(app.get(KeyStoreHealth).isHealthy()).resolves.toBe(true);
    const ciphertext = await app.get(SeedCipherPort).encryptSeed(SERVER_SEED);

    expect(ciphertext).toMatch(/^vault:v\d+:/);
    expect(app.get(SigningPort)).toBeInstanceOf(VaultKeyStore);
    expect(() => app.get(KeyProvisioningPort)).toThrow();
    await app.close();
  });

  it('onboarding-service отримує створення ключів, але не seed', async () => {
    const app = await start('onboarding-service', 'ONBOARDING');

    await expect(
      app.get(KeyProvisioningPort).createSigningKey(KEY),
    ).resolves.toMatch(/^[0-9a-f]{64}$/);
    expect(app.get(SigningPort)).toBeInstanceOf(VaultKeyStore);
    expect(() => app.get(SeedCipherPort)).toThrow();
    await app.close();
  });
});
