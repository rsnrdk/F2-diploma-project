import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashApiKey, PlatformEntity } from '@pfaas/core-db';
import {
  type CoreTestDatabase,
  startCoreDatabase,
} from '@pfaas/core-db/testing';
import { startVault, type VaultTestServer } from '@pfaas/key-store/testing';
import type { DataSource } from 'typeorm';
import {
  ApiKeyNotFoundError,
  PlatformNotFoundError,
} from './api-keys/api-keys.errors';
import { ApiKeysService } from './api-keys/api-keys.service';
import { AppModule } from './app.module';

describe('onboarding-service зі справжніми базою і Vault', () => {
  let database: CoreTestDatabase;
  let vault: VaultTestServer;
  let owner: DataSource;
  let app: INestApplication;
  let baseUrl: string;
  let apiKeys: ApiKeysService;

  beforeAll(async () => {
    [database, vault] = await Promise.all([startCoreDatabase(), startVault()]);
    owner = await database.connect('core_owner');
    await owner.runMigrations({ transaction: 'each' });
    await owner.getRepository(PlatformEntity).insert([
      { platformId: 'platform_A', name: 'A' },
      { platformId: 'platform_B', name: 'B' },
      { platformId: 'platform_C', name: 'C' },
    ]);

    const { host, port, password } = database.connection('onboarding');
    process.env['CORE_DB_HOST'] = host;
    process.env['CORE_DB_PORT'] = String(port);
    process.env['ONBOARDING_DB_PASSWORD'] = password;
    Object.assign(process.env, await vault.envFor('onboarding-service'));

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    apiKeys = app.get(ApiKeysService);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.stop(), vault?.stop()]);
  }, 60_000);

  it.each(['/health/live', '/health/ready'])(
    'GET %s – 200, не кешується, має X-Request-Id',
    async (path) => {
      const response = await fetch(baseUrl + path);

      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
      await expect(response.json()).resolves.toMatchObject({ status: 'ok' });
    },
  );

  it('Vault запечатаний: ready 503, live 200', async () => {
    await vault.asRoot('POST', 'sys/seal');

    const ready = await fetch(`${baseUrl}/health/ready`);
    expect(ready.status).toBe(503);
    await expect(ready.json()).resolves.toMatchObject({
      details: { postgres: { status: 'up' }, vault: { status: 'down' } },
    });
    expect((await fetch(`${baseUrl}/health/live`)).status).toBe(200);

    await vault.unseal();
    expect((await fetch(`${baseUrl}/health/ready`)).status).toBe(200);
  });

  describe('ApiKeysService', () => {
    it('видає ключ, а в базі лишає тільки його хеш', async () => {
      const before = Date.now();
      const issued = await apiKeys.issue('platform_A', 'production');
      const rows = await owner.query<{ row: string; key_hash: string }[]>(
        `SELECT k::text AS row, key_hash FROM api_keys k WHERE api_key_id = $1`,
        [issued.apiKeyId],
      );

      expect(issued).toEqual({
        apiKeyId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        platformId: 'platform_A',
        label: 'production',
        createdAt: expect.any(Date),
        revokedAt: null,
        apiKey: expect.stringMatching(/^pfaas_[A-Za-z0-9_-]{43}$/),
      });
      // Час бази; годинники контейнера і машини можуть трохи розходитися
      expect(Math.abs(issued.createdAt.getTime() - before)).toBeLessThan(
        60_000,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.key_hash).toBe(hashApiKey(issued.apiKey));
      expect(rows[0]?.row).not.toContain(issued.apiKey.slice('pfaas_'.length));
    });

    it('невідома платформа – PlatformNotFoundError', async () => {
      await expect(apiKeys.issue('platform_ghost', 'x')).rejects.toBeInstanceOf(
        PlatformNotFoundError,
      );
    });

    it('інша помилка бази не маскується під «немає платформи»', async () => {
      await expect(apiKeys.issue('platform_A', '')).rejects.toMatchObject({
        driverError: { constraint: 'api_keys_label_length' },
      });
    });

    it('список: лише ключі цієї платформи, за часом, без хешів і самих ключів', async () => {
      const first = await apiKeys.issue('platform_B', 'first');
      const second = await apiKeys.issue('platform_B', 'second');
      const list = await apiKeys.list('platform_B');

      expect(list.map((key) => key.apiKeyId)).toEqual([
        first.apiKeyId,
        second.apiKeyId,
      ]);
      for (const key of list) {
        expect(Object.keys(key).sort()).toEqual([
          'apiKeyId',
          'createdAt',
          'label',
          'platformId',
          'revokedAt',
        ]);
      }
    });

    it('відкликання: ставить час і лишає його при повторі, інших ключів не чіпає', async () => {
      const old = await apiKeys.issue('platform_C', 'old');
      const replacement = await apiKeys.issue('platform_C', 'new');

      const revoked = await apiKeys.revoke('platform_C', old.apiKeyId);
      expect(revoked.revokedAt).toBeInstanceOf(Date);
      await expect(apiKeys.revoke('platform_C', old.apiKeyId)).resolves.toEqual(
        revoked,
      );

      const list = await apiKeys.list('platform_C');
      expect(list.map((key) => [key.apiKeyId, key.revokedAt])).toEqual([
        [old.apiKeyId, revoked.revokedAt],
        [replacement.apiKeyId, null],
      ]);
    });

    it('чужий ключ відкликати не можна', async () => {
      const { apiKeyId } = await apiKeys.issue('platform_A', 'mine');

      await expect(
        apiKeys.revoke('platform_B', apiKeyId),
      ).rejects.toBeInstanceOf(ApiKeyNotFoundError);
      const list = await apiKeys.list('platform_A');
      expect(
        list.find((key) => key.apiKeyId === apiKeyId)?.revokedAt,
      ).toBeNull();
    });
  });
});
