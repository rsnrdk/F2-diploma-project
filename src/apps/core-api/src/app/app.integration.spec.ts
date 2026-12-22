import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ApiKeyEntity,
  generateApiKey,
  hashApiKey,
  PlatformEntity,
} from '@pfaas/core-db';
import {
  type CoreTestDatabase,
  startCoreDatabase,
} from '@pfaas/core-db/testing';
import type { DataSource } from 'typeorm';
import { AppModule } from './app.module';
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
  let database: CoreTestDatabase;
  let onboarding: DataSource;
  let app: INestApplication;
  let baseUrl: string;

  /** Видає ключ так, як це робить onboarding-service */
  async function issue(platformId: string): Promise<string> {
    const apiKey = generateApiKey();
    await onboarding.getRepository(ApiKeyEntity).insert({
      platformId,
      label: 'test',
      keyHash: hashApiKey(apiKey) as string,
    });
    return apiKey;
  }

  const revoke = (apiKey: string) =>
    onboarding
      .getRepository(ApiKeyEntity)
      .update(
        { keyHash: hashApiKey(apiKey) as string },
        { revokedAt: () => 'now()' },
      );

  const get = (path: string, authorization?: string) =>
    fetch(baseUrl + path, {
      headers: authorization === undefined ? {} : { authorization },
    });

  beforeAll(async () => {
    database = await startCoreDatabase();
    const owner = await database.connect('core_owner');
    await owner.runMigrations({ transaction: 'each' });
    onboarding = await database.connect('onboarding');
    await onboarding.getRepository(PlatformEntity).insert([
      { platformId: 'platform_A', name: 'A' },
      { platformId: 'platform_B', name: 'B' },
    ]);

    const { host, port, password } = database.connection('core_api');
    process.env['CORE_DB_HOST'] = host;
    process.env['CORE_DB_PORT'] = String(port);
    process.env['CORE_API_DB_PASSWORD'] = password;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestController],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await database?.stop();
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

  // Останнім: зупиняє базу
  it('база недоступна: ready 503, live 200, правильний ключ – 500, а не 401', async () => {
    const valid = `Bearer ${await issue('platform_A')}`;
    await database.stop();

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
