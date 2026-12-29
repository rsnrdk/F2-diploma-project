import { Controller, Get } from '@nestjs/common';
import { generateApiKey, hashApiKey } from '@pfaas/core-db';
import { Registry } from '@prometheus-io/client';
import {
  type CoreApiTestApp,
  startCoreApi,
} from '../testing/core-api-test-app';
import { PlatformId } from './auth/platform-id.decorator';
import { Public } from './auth/public.decorator';

// Захищених маршрутів у core-api ще немає, тому guard перевіряється на тестових
@Controller('test')
class TestController {
  /** Навмисно без жодної позначки: захист має діяти сам */
  @Get('platform')
  platform(@PlatformId() platformId: string) {
    return { platformId };
  }

  @Public()
  @Get('public')
  open() {
    return { ok: true };
  }

  @Public()
  @Get('misused')
  misused(@PlatformId() platformId: string) {
    return { platformId };
  }
}

describe('core-api зі справжньою базою', () => {
  let core: CoreApiTestApp;

  const issue = (platformId: string) => core.issue(platformId);
  const revoke = (apiKey: string) => core.revoke(apiKey);
  const get = (path: string, authorization?: string) =>
    core.get(path, authorization === undefined ? {} : { authorization });

  beforeAll(async () => {
    core = await startCoreApi({
      controllers: [TestController],
      // Ліміти тут не заважають, їх перевіряє rate-limit.integration.spec.ts
      limits: { platform: 1000, public: 1000, badKey: 1000 },
    });
  }, 180_000);

  afterAll(async () => {
    await core?.stop();
  }, 60_000);

  describe('health', () => {
    it.each(['/health/live', '/health/ready'])(
      'GET %s – 200 без ключа, не кешується, має X-Request-Id',
      async (path) => {
        const response = await get(path);

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toContain('no-store');
        expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
        await expect(response.json()).resolves.toMatchObject({ status: 'ok' });
      },
    );
  });

  describe('без Vault (11 §7)', () => {
    const readiness = async () => {
      const response = await get('/health/ready');
      return [response.status, await response.json()];
    };

    it('запечатаний: ready 200 degraded, платформи обслуговуються', async () => {
      await core.vault.asRoot('POST', 'sys/seal');

      expect(await readiness()).toMatchObject([
        200,
        {
          status: 'degraded',
          details: {
            postgres: { status: 'up' },
            vault: { status: 'degraded', message: 'unavailable' },
          },
        },
      ]);
      const apiKey = await issue('platform_A');
      expect((await get('/test/platform', `Bearer ${apiKey}`)).status).toBe(
        200,
      );

      await core.vault.unseal();
      expect(await readiness()).toMatchObject([200, { status: 'ok' }]);
    });

    it('завис: ready відповідає 200 за секунду, а не чекає весь таймаут Vault', async () => {
      const signalVault = (signal: string) =>
        core.vault.exec('sh', '-c', `kill -${signal} $(pidof vault)`);
      await signalVault('STOP');

      const startedAt = Date.now();
      const result = await readiness();
      const elapsedMs = Date.now() - startedAt;
      await signalVault('CONT');

      expect(result).toMatchObject([200, { status: 'degraded' }]);
      expect(elapsedMs).toBeLessThan(1_800); // таймаут самого Vault – 2000
    });
  });

  describe('API-ключ', () => {
    it('визначає платформу: кожен ключ – свою', async () => {
      const a = await get(
        '/test/platform',
        `Bearer ${await issue('platform_A')}`,
      );
      const b = await get(
        '/test/platform',
        `Bearer ${await issue('platform_B')}`,
      );

      expect(a.status).toBe(200);
      await expect(a.json()).resolves.toEqual({ platformId: 'platform_A' });
      await expect(b.json()).resolves.toEqual({ platformId: 'platform_B' });
    });

    it('назва схеми нечутлива до регістру', async () => {
      const response = await get(
        '/test/platform',
        `bearer ${await issue('platform_A')}`,
      );

      expect(response.status).toBe(200);
    });

    it('усі відмови однакові: 401 і той самий текст', async () => {
      const valid = await issue('platform_A');
      const revoked = await issue('platform_A');
      await revoke(revoked);

      const attempts: [string, string | undefined][] = [
        ['без заголовка', undefined],
        ['порожня схема', 'Bearer'],
        ['без схеми', valid],
        ['інша схема', `Basic ${valid}`],
        ['зайве слово', `Bearer ${valid} x`],
        ['не наш формат', 'Bearer secret'],
        ['хеш замість ключа', `Bearer ${hashApiKey(valid)}`],
        ['невідомий ключ', `Bearer ${generateApiKey()}`],
        ['ключ іншим регістром', `Bearer pfaas_${swapCase(valid.slice(6))}`],
        ['відкликаний ключ', `Bearer ${revoked}`],
      ];
      for (const [name, authorization] of attempts) {
        const response = await get('/test/platform', authorization);

        expect([name, response.status]).toEqual([name, 401]);
        expect(response.headers.get('www-authenticate')).toBe('Bearer');
        await expect(response.json()).resolves.toMatchObject({
          message: 'Invalid API key',
        });
      }
    });

    it('заміна без зупинки: діють обидва ключі, після відкликання – лише новий', async () => {
      const oldKey = `Bearer ${await issue('platform_A')}`;
      const newKey = await issue('platform_A');
      const statuses = async () => [
        (await get('/test/platform', oldKey)).status,
        (await get('/test/platform', `Bearer ${newKey}`)).status,
      ];

      expect(await statuses()).toEqual([200, 200]);
      await revoke(oldKey.slice('Bearer '.length));
      expect(await statuses()).toEqual([401, 200]); // уже наступний запит
    });
  });

  describe('@Public()', () => {
    it('маршрут відкритий без ключа', async () => {
      expect((await get('/test/public')).status).toBe(200);
    });

    it('@PlatformId() на ньому – помилка 500, а не порожня платформа', async () => {
      expect((await get('/test/misused')).status).toBe(500);
    });
  });

  it('метрики (11 §9): запити, Vault і пул бази; на порту API їх немає', async () => {
    const valid = `Bearer ${await issue('platform_A')}`;
    await get('/test/platform', valid);
    await get('/test/platform');
    const metrics = await core.app.get(Registry).metrics();

    for (const [name, labels] of [
      ['http_request', 'method="GET",route="/test/platform",status="200"'],
      ['http_request', 'method="GET",route="/test/platform",status="401"'],
      ['vault_request', 'operation="auth/approle",status="200"'],
    ]) {
      expect(metrics).toContain(`${name}_duration_seconds_count{${labels}} `);
    }
    expect(metrics).toMatch(/^db_pool_max_connections 10$/m);
    for (const path of ['/metrics', '/METRICS', '/metrics/']) {
      expect((await get(path, valid)).status).toBe(404);
    }
  });

  // Останнім: зупиняє базу
  it('база недоступна: ready 503, live 200, правильний ключ – 500, а не 401', async () => {
    const valid = `Bearer ${await issue('platform_A')}`;
    await core.database.stop();

    expect((await get('/health/ready')).status).toBe(503);
    expect((await get('/health/live')).status).toBe(200);
    expect((await get('/test/platform', valid)).status).toBe(500);
  }, 60_000);
});

function swapCase(text: string): string {
  return [...text]
    .map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))
    .join('');
}
