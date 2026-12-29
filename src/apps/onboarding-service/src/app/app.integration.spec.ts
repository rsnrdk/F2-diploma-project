import { hashApiKey } from '@pfaas/core-db';
import {
  ADMIN_TOKEN,
  type OnboardingTestApp,
  openAndCloseApp,
  startOnboarding,
} from '../testing/onboarding-test-app';
import { ApiKeysService } from './api-keys/api-keys.service';
import { ApiKeyNotFoundError, PlatformNotFoundError } from './errors';

describe('onboarding-service зі справжніми базою і Vault', () => {
  let onboarding: OnboardingTestApp;
  let apiKeys: ApiKeysService;

  const request: OnboardingTestApp['request'] = (...args) =>
    onboarding.request(...args);

  beforeAll(async () => {
    onboarding = await startOnboarding();
    apiKeys = onboarding.app.get(ApiKeysService);
    for (const name of ['A', 'B', 'C']) {
      await request('POST', '/platforms', {
        platformId: `platform_${name}`,
        name,
      });
    }
  }, 180_000);

  afterAll(async () => {
    await onboarding?.stop();
  }, 60_000);

  it.each(['/health/live', '/health/ready'])(
    'GET %s – 200 без токена, не кешується, має X-Request-Id',
    async (path) => {
      const { status, headers, body } = await request(
        'GET',
        path,
        undefined,
        {},
      );

      expect(status).toBe(200);
      expect(headers.get('cache-control')).toContain('no-store');
      expect(headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
      expect(body).toMatchObject({ status: 'ok' });
    },
  );

  it('Vault запечатаний: ready 503, live 200', async () => {
    await onboarding.vault.asRoot('POST', 'sys/seal');

    const ready = await request('GET', '/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.body).toMatchObject({
      details: { postgres: { status: 'up' }, vault: { status: 'down' } },
    });
    expect((await request('GET', '/health/live')).status).toBe(200);

    await onboarding.vault.unseal();
    expect((await request('GET', '/health/ready')).status).toBe(200);
  });

  describe('токен адміністратора', () => {
    const uuid = '00000000-0000-7000-8000-000000000000';

    it.each([
      ['POST', '/platforms'],
      ['GET', '/platforms'],
      ['PUT', '/platforms/platform_A/limits'],
      ['PUT', '/platforms/platform_A/signing-keys/1'],
      ['GET', '/platforms/platform_A/signing-keys'],
      ['POST', '/platforms/platform_A/signing-keys/1/revoke'],
      ['POST', '/platforms/platform_A/api-keys'],
      ['GET', '/platforms/platform_A/api-keys'],
      ['POST', `/platforms/platform_A/api-keys/${uuid}/revoke`],
    ])('%s %s без токена – 401', async (method, path) => {
      const { status, headers } = await request(method, path, undefined, {});

      expect(status).toBe(401);
      expect(headers.get('www-authenticate')).toBe('Bearer');
    });

    it.each([
      ['хибний', `Bearer ${ADMIN_TOKEN.replace('0', '1')}`],
      ['лише початок', `Bearer ${ADMIN_TOKEN.slice(0, -1)}`],
      ['зайвий символ', `Bearer ${ADMIN_TOKEN}x`],
      ['порожній', 'Bearer '],
      ['інша схема', `Basic ${ADMIN_TOKEN}`],
      ['без схеми', ADMIN_TOKEN],
    ])('%s – 401', async (_, authorization) => {
      const reply = await request('GET', '/platforms', undefined, {
        authorization,
      });
      expect(reply.status).toBe(401);
    });

    it('API-ключ платформи адміністратором не робить', async () => {
      const { apiKey } = await apiKeys.issue('platform_A', 'not admin');
      const reply = await request('GET', '/platforms', undefined, {
        authorization: `Bearer ${apiKey}`,
      });
      expect(reply.status).toBe(401);
    });

    it.each(['', 'short', `with space ${ADMIN_TOKEN}`])(
      'ONBOARDING_ADMIN_TOKEN="%s" – сервіс не стартує',
      async (token) => {
        process.env['ONBOARDING_ADMIN_TOKEN'] = token;
        await expect(openAndCloseApp()).rejects.toThrow(
          'ONBOARDING_ADMIN_TOKEN',
        );
        process.env['ONBOARDING_ADMIN_TOKEN'] = ADMIN_TOKEN;
      },
    );
  });

  describe('платформи', () => {
    it('створення: політика за замовчуванням, платформа видна у списку', async () => {
      const { status, body } = await request('POST', '/platforms', {
        platformId: 'platform_new-1',
        name: ' Нова платформа ',
      });

      expect(status).toBe(201);
      expect(body).toEqual({
        platformId: 'platform_new-1',
        name: 'Нова платформа',
        maxRolls: 1000,
        maxAgeSeconds: 86_400,
        maxRollsLimit: 10_000,
        maxAgeSecondsLimit: 604_800,
        requestsPerSecond: 100,
        createdAt: expect.any(String),
      });
      const list = await request('GET', '/platforms');
      expect(list.body).toContainEqual(body);
      expect(
        list.body.map((item: { platformId: string }) => item.platformId),
      ).toEqual(['platform_A', 'platform_B', 'platform_C', 'platform_new-1']);
    });

    it('той самий platformId удруге – 409, назва не змінюється', async () => {
      const { status, body } = await request('POST', '/platforms', {
        platformId: 'platform_A',
        name: 'Інша',
      });

      expect(status).toBe(409);
      expect(body).toMatchObject({ code: 'PLATFORM_EXISTS' });
      const { body: list } = await request('GET', '/platforms');
      expect(list[0]).toMatchObject({ platformId: 'platform_A', name: 'A' });
    });

    it.each<[string, unknown]>([
      ['без тіла', undefined],
      ['без назви', { platformId: 'platform_X' }],
      ['порожня назва', { platformId: 'platform_X', name: ' ' }],
      ['задовга назва', { platformId: 'platform_X', name: 'x'.repeat(201) }],
      ['керівний символ', { platformId: 'platform_X', name: 'a\u0000b' }],
      ['назва не рядок', { platformId: 'platform_X', name: 1 }],
      ['без префікса', { platformId: 'X', name: 'X' }],
      ['шлях у platformId', { platformId: 'platform_X/../Y', name: 'X' }],
      ['задовгий', { platformId: `platform_${'x'.repeat(65)}`, name: 'X' }],
      ['зайве поле', { platformId: 'platform_X', name: 'X', maxRolls: 5 }],
    ])('%s – 400', async (_, body) => {
      expect((await request('POST', '/platforms', body)).status).toBe(400);
    });

    it.each(['platform_A%00', 'platform_A%2F..', 'A'])(
      'platformId "%s" в адресі – 400',
      async (platformId) => {
        for (const kind of ['signing-keys', 'api-keys']) {
          const path = `/platforms/${platformId}/${kind}`;
          expect((await request('GET', path)).status).toBe(400);
        }
      },
    );
  });

  describe('API-ключі через HTTP', () => {
    const path = '/platforms/platform_B/api-keys';

    it('видати, побачити у списку без самого ключа, відкликати', async () => {
      const issued = await request('POST', path, { label: 'http' });
      expect(issued.status).toBe(201);
      expect(issued.headers.get('cache-control')).toBe('no-store');
      const { apiKey, ...info } = issued.body;
      expect(apiKey).toMatch(/^pfaas_/);

      const list = await request('GET', path);
      expect(list.body).toEqual([info]);

      const revoked = await request('POST', `${path}/${info.apiKeyId}/revoke`);
      expect(revoked.status).toBe(200);
      expect(revoked.body).toEqual({ ...info, revokedAt: expect.any(String) });
      await onboarding.owner.query('DELETE FROM api_keys');
    });

    it('помилки: невідома платформа й ключ – 404, хибні дані – 400', async () => {
      const ghost = '/platforms/platform_ghost/api-keys';
      const uuid = '00000000-0000-7000-8000-000000000000';
      const codes = await Promise.all([
        request('GET', ghost),
        request('POST', ghost, { label: 'x' }),
        request('POST', `${path}/${uuid}/revoke`),
        request('POST', `${path}/not-a-uuid/revoke`),
        request('POST', path, { label: '' }),
        request('POST', path, { label: 'x'.repeat(101) }),
      ]);
      expect(codes.map(({ status, body }) => [status, body.code])).toEqual([
        [404, 'PLATFORM_NOT_FOUND'],
        [404, 'PLATFORM_NOT_FOUND'],
        [404, 'API_KEY_NOT_FOUND'],
        [400, undefined],
        [400, undefined],
        [400, undefined],
      ]);
    });
  });

  describe('ApiKeysService', () => {
    it('видає ключ, а в базі лишає тільки його хеш', async () => {
      const before = Date.now();
      const issued = await apiKeys.issue('platform_A', 'production');
      const rows = await onboarding.owner.query<
        { row: string; key_hash: string }[]
      >(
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
