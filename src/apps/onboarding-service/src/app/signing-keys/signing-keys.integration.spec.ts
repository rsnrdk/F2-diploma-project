import { setTimeout as sleep } from 'node:timers/promises';
import {
  canonicalHash,
  type CertifiedKey,
  isKeyValidAt,
  parseCertifiedKey,
  verifyCertificate,
  verifySignedObject,
} from '@pfaas/crypto-core';
import { KeyProvisioningPort } from '@pfaas/key-store';
import {
  type OnboardingTestApp,
  openApp,
  openAndCloseApp,
  send,
  startOnboarding,
} from '../../testing/onboarding-test-app';

const YEAR_MS = 365 * 24 * 60 * 60_000;

describe('ключі підпису платформ', () => {
  let onboarding: OnboardingTestApp;
  let platforms = 0;

  beforeAll(async () => {
    onboarding = await startOnboarding();
  }, 180_000);

  afterAll(async () => {
    await onboarding?.stop();
  }, 60_000);

  /** Нова платформа для кожного тесту: стан одного не впливає на інший */
  async function newPlatform(): Promise<string> {
    const platformId = `platform_${++platforms}`;
    const { status } = await onboarding.request('POST', '/platforms', {
      platformId,
      name: 'Test',
    });
    expect(status).toBe(201);
    return platformId;
  }

  const certify = (platformId: string, version: number | string) =>
    onboarding.request(
      'PUT',
      `/platforms/${platformId}/signing-keys/${version}`,
    );
  const revoke = (platformId: string, version: number) =>
    onboarding.request(
      'POST',
      `/platforms/${platformId}/signing-keys/${version}/revoke`,
    );
  const list = async (platformId: string): Promise<CertifiedKey[]> =>
    (await onboarding.request('GET', `/platforms/${platformId}/signing-keys`))
      .body;

  /** Підпис ключем платформи: у справжній системі його робить core-api */
  async function signAsCoreApi(
    keyId: string,
    payload: { timestamp: string },
  ): Promise<Uint8Array> {
    const { signature } = await onboarding.vault.asRoot(
      'POST',
      `transit/sign/${keyId}`,
      { input: Buffer.from(canonicalHash(payload)).toString('base64') },
    );
    return Buffer.from(signature.replace('vault:v1:', ''), 'base64');
  }

  const publicKeyInVault = async (keyId: string): Promise<string> => {
    const { keys } = await onboarding.vault.asRoot(
      'GET',
      `transit/keys/${keyId}`,
    );
    return Buffer.from(keys['1'].public_key, 'base64').toString('hex');
  };

  it('перший ключ: сертифікат проходить перевірку верифікатора', async () => {
    const platformId = await newPlatform();
    const keyId = `${platformId}_signing_key_v1`;
    const { status, body } = await certify(platformId, 1);

    expect(status).toBe(200);
    expect(body).toEqual({
      platformId,
      public_key: await publicKeyInVault(keyId),
      keyId,
      issuedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}\.\d{3}Z$/),
      validUntil: expect.any(String),
      root_signature: expect.stringMatching(/^[A-Za-z0-9+/]{86}==$/),
      status: 'active',
      revokedAt: null,
    });
    expect(Date.parse(body.validUntil) - Date.parse(body.issuedAt)).toBe(
      YEAR_MS,
    );
    // Годинники контейнера і машини можуть трохи розходитися
    expect(Math.abs(Date.parse(body.issuedAt) - Date.now())).toBeLessThan(
      60_000,
    );

    const certificate = parseCertifiedKey(body);
    const { rootPublicKey } = onboarding.vault;
    expect(verifyCertificate(certificate, rootPublicKey)).toBe(true);
    for (const forged of [
      { platformId: 'platform_other' },
      { public_key: '00'.repeat(32) },
      { validUntil: '2099-01-01T00:00:00.000Z' },
    ]) {
      expect(
        verifyCertificate({ ...certificate, ...forged }, rootPublicKey),
      ).toBe(false);
    }
  });

  it('приватний ключ вивантажити не можна', async () => {
    const platformId = await newPlatform();
    const { body } = await certify(platformId, 1);

    await expect(
      onboarding.vault.asRoot('GET', `transit/keys/${body.keyId}`),
    ).resolves.toMatchObject({
      type: 'ed25519',
      exportable: false,
      allow_plaintext_backup: false,
    });
  });

  it('повтор повертає той самий сертифікат, а не видає новий', async () => {
    const platformId = await newPlatform();
    const first = await certify(platformId, 1);

    expect((await certify(platformId, 1)).body).toEqual(first.body);
    await expect(list(platformId)).resolves.toEqual([first.body]);
  });

  it('два однакові запити одночасно – обидва отримують той сертифікат, що в базі', async () => {
    const platformId = await newPlatform();
    const lock = onboarding.owner.createQueryRunner();
    const waiting = async (count: number) => {
      const query = `SELECT count(*)::int AS count FROM pg_locks
        WHERE NOT granted AND relation = 'certified_keys'::regclass`;
      while ((await lock.query(query))[0].count !== count) {
        await sleep(10);
      }
    };

    // Читати можна, записувати – ні: обидва запити встигають підписати свій сертифікат
    await lock.startTransaction();
    await lock.query('LOCK TABLE certified_keys IN SHARE MODE');
    const first = certify(platformId, 1);
    await waiting(1);
    const second = certify(platformId, 1); // видано пізніше – issuedAt інший
    await waiting(2);
    await lock.commitTransaction();
    await lock.release();

    const [certificate, ...others] = await list(platformId);
    expect(others).toEqual([]);
    for (const { status, body } of await Promise.all([first, second])) {
      expect(status).toBe(200);
      expect(body).toEqual(certificate);
    }
  });

  it('збій після створення ключа у Vault: повтор сертифікує той самий ключ', async () => {
    const platformId = await newPlatform();
    const orphan = await onboarding.app
      .get(KeyProvisioningPort)
      .createSigningKey(`${platformId}_signing_key_v1`);
    await expect(list(platformId)).resolves.toEqual([]);

    const { status, body } = await certify(platformId, 1);
    expect(status).toBe(200);
    expect(body.public_key).toBe(orphan);
  });

  it('ротація з перекриттям: обидва ключі чинні, підписи обох проходять перевірку', async () => {
    const platformId = await newPlatform();
    const v1 = (await certify(platformId, 1)).body;
    const v2 = (await certify(platformId, 2)).body;

    // Старий сертифікат не змінився ні на символ
    await expect(list(platformId)).resolves.toEqual([v1, v2]);
    expect(v2.keyId).toBe(`${platformId}_signing_key_v2`);
    expect(v2.public_key).not.toBe(v1.public_key);

    // Перекриття – від видачі v2 до кінця дії v1
    expect(isKeyValidAt(v1, v2.issuedAt)).toBe(true);
    expect(isKeyValidAt(v2, v2.issuedAt)).toBe(true);
    expect(isKeyValidAt(v1, v1.validUntil)).toBe(false);
    expect(isKeyValidAt(v2, v1.validUntil)).toBe(true);

    const payload = { timestamp: v2.issuedAt };
    for (const { keyId, public_key } of [v1, v2]) {
      const signature = await signAsCoreApi(keyId, payload);
      const publicKey = Buffer.from(public_key, 'hex');
      expect(verifySignedObject(publicKey, payload, signature)).toBe(true);
    }
  });

  it.each([0, -1, 2, 5, 99_999_999_999_999])(
    'версія %i не наступна за порядком – 409, ключа у Vault немає',
    async (version) => {
      const platformId = await newPlatform();
      const { status, body } = await certify(platformId, version);

      expect(status).toBe(409);
      expect(body).toMatchObject({ code: 'KEY_VERSION_CONFLICT' });
      expect(body.message).toContain('is 1');
      await expect(list(platformId)).resolves.toEqual([]);
      const { keys } = await onboarding.vault.asRoot('LIST', 'transit/keys');
      expect(keys.join()).not.toContain(`${platformId}_`);
    },
  );

  it.each(['abc', '1.5', '1e2'])('версія "%s" – 400', async (version) => {
    expect((await certify('platform_1', version)).status).toBe(400);
  });

  it('невідома платформа – 404 на всіх маршрутах, ключ у Vault не створюється', async () => {
    for (const reply of [
      await certify('platform_ghost', 1),
      await revoke('platform_ghost', 1),
      await onboarding.request('GET', '/platforms/platform_ghost/signing-keys'),
    ]) {
      expect(reply.status).toBe(404);
      expect(reply.body).toMatchObject({ code: 'PLATFORM_NOT_FOUND' });
    }
    const { keys } = await onboarding.vault.asRoot('LIST', 'transit/keys');
    expect(keys.join()).not.toContain('platform_ghost');
  });

  describe('відкликання', () => {
    it('підписи до revokedAt чинні, після – ні; інших ключів не чіпає', async () => {
      const platformId = await newPlatform();
      const v1 = (await certify(platformId, 1)).body;
      const v2 = (await certify(platformId, 2)).body;
      const { status, body } = await revoke(platformId, 1);

      expect(status).toBe(200);
      expect(body).toEqual({
        ...v1,
        status: 'revoked',
        revokedAt: expect.any(String),
      });
      // Сам сертифікат лишається справжнім: status і revokedAt root-ключ не підписує
      const certificate = parseCertifiedKey(body);
      expect(
        verifyCertificate(certificate, onboarding.vault.rootPublicKey),
      ).toBe(true);
      expect(isKeyValidAt(certificate, v1.issuedAt)).toBe(true);
      expect(isKeyValidAt(certificate, body.revokedAt)).toBe(false);
      await expect(list(platformId)).resolves.toEqual([body, v2]);
    });

    it('повтор не змінює часу першого відкликання', async () => {
      const platformId = await newPlatform();
      await certify(platformId, 1);
      const first = await revoke(platformId, 1);

      expect((await revoke(platformId, 1)).body).toEqual(first.body);
      // Повторний запит на сертифікацію ключа не оживляє
      expect((await certify(platformId, 1)).body).toEqual(first.body);
    });

    it('після відкликання єдиного ключа можна видати наступний', async () => {
      const platformId = await newPlatform();
      await certify(platformId, 1);
      await revoke(platformId, 1);

      expect((await certify(platformId, 2)).body.status).toBe('active');
    });

    it('ключа з такою версією немає – 404', async () => {
      const platformId = await newPlatform();
      const { status, body } = await revoke(platformId, 1);

      expect(status).toBe(404);
      expect(body).toMatchObject({ code: 'SIGNING_KEY_NOT_FOUND' });
    });
  });

  it('Vault недоступний: сертифікація – 503 без сліду в базі, а відкликання працює', async () => {
    const platformId = await newPlatform();
    await certify(platformId, 1);
    await onboarding.vault.asRoot('POST', 'sys/seal');

    const failed = await certify(platformId, 2);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({
      statusCode: 503,
      code: 'VAULT_UNAVAILABLE',
      message: 'Key store is temporarily unavailable',
    });
    expect((await revoke(platformId, 1)).body.status).toBe('revoked');
    await expect(list(platformId)).resolves.toHaveLength(1);

    await onboarding.vault.unseal();
    expect((await certify(platformId, 2)).status).toBe(200);
  });

  describe('PFAAS_ROOT_PUBLIC_KEY', () => {
    const published = () => process.env['PFAAS_ROOT_PUBLIC_KEY'] as string;

    async function withRootKey<T>(
      key: string,
      action: () => Promise<T>,
    ): Promise<T> {
      const original = published();
      process.env['PFAAS_ROOT_PUBLIC_KEY'] = key;
      try {
        return await action();
      } finally {
        process.env['PFAAS_ROOT_PUBLIC_KEY'] = original;
      }
    }

    it('не той, що у Vault: сертифікат не зберігається', async () => {
      const platformId = await newPlatform();
      const { body } = await certify(platformId, 1);
      // Справжній ключ Ed25519, але чужий
      const app = await withRootKey(body.public_key, openApp);

      const path = `/platforms/${platformId}/signing-keys/2`;
      const reply = await send(app, 'PUT', path);
      await app.close();

      expect(reply.status).toBe(500);
      expect(reply.body).toMatchObject({ code: 'ROOT_KEY_MISMATCH' });
      await expect(list(platformId)).resolves.toEqual([body]);
    });

    it('не задано – сервіс не стартує', async () => {
      await expect(withRootKey('', openAndCloseApp)).rejects.toThrow(
        'PFAAS_ROOT_PUBLIC_KEY',
      );
    });
  });
});
