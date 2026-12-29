import { inspect } from 'node:util';
import { sha256Utf8 } from '@pfaas/crypto-core';
import { SERVER_SEED } from '@pfaas/test-vectors';
import { KeyStoreUnavailableError, SeedDecryptionError } from '../lib/errors';
import { InMemoryKeyStore } from './in-memory-key-store';
import { describeKeyStoreContract } from './key-store.contract';

describeKeyStoreContract('InMemoryKeyStore', async () => {
  const store = new InMemoryKeyStore();
  return {
    signing: store,
    seedCipher: store,
    provisioning: store,
    rootPublicKey: store.rootPublicKey,
  };
});

// Те, що стосується лише цієї реалізації
describe('InMemoryKeyStore', () => {
  const KEY = 'platform_A_signing_key_v1';
  const hash = sha256Utf8('message');

  it('unavailable: усі операції падають, після відновлення ключі на місці', async () => {
    const store = new InMemoryKeyStore();
    const publicKey = await store.createSigningKey(KEY);
    const ciphertext = await store.encryptSeed(SERVER_SEED);

    await expect(store.isHealthy()).resolves.toBe(true);
    store.unavailable = true;
    await expect(store.isHealthy()).resolves.toBe(false);
    for (const call of [
      () => store.createSigningKey(KEY),
      () => store.sign(KEY, hash),
      () => store.signBatch(KEY, [hash]),
      () => store.encryptSeed(SERVER_SEED),
      () => store.decryptSeed(ciphertext),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(KeyStoreUnavailableError);
    }

    store.unavailable = false;
    await expect(store.createSigningKey(KEY)).resolves.toBe(publicKey);
    expect((await store.decryptSeed(ciphertext)).toString()).toBe(SERVER_SEED);
  });

  it('два сховища – різні ключі: шифротекст одного інше не відкриє', async () => {
    const ciphertext = await new InMemoryKeyStore().encryptSeed(SERVER_SEED);

    await expect(
      new InMemoryKeyStore().decryptSeed(ciphertext),
    ).rejects.toBeInstanceOf(SeedDecryptionError);
  });

  it('обрізаний шифротекст не приймається за жодної довжини', async () => {
    const store = new InMemoryKeyStore();
    const ciphertext = await store.encryptSeed(SERVER_SEED);
    const bodyStart = ciphertext.lastIndexOf(':') + 1;
    const sealed = Buffer.from(ciphertext.slice(bodyStart), 'base64');

    expect(sealed).toHaveLength(12 + 64 + 16); // IV + seed + тег

    // Обрізаємо байти, а не символи: без останнього "=" base64 дає ті самі байти
    for (let length = 0; length < sealed.length; length += 1) {
      const cut = sealed.subarray(0, length).toString('base64');
      await expect(
        store.decryptSeed(ciphertext.slice(0, bodyStart) + cut),
      ).rejects.toBeInstanceOf(SeedDecryptionError);
    }
  });

  it('console.log сховища показує лише публічне', () => {
    const store = new InMemoryKeyStore();

    expect(Object.keys(store).sort()).toEqual(['rootPublicKey', 'unavailable']);
    expect(inspect(store, { depth: null })).not.toMatch(/private|seedKey/i);
  });
});
