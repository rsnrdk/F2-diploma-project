import { Controller, Get } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ApiKeyEntity, generateApiKey } from '@pfaas/core-db';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Repository } from 'typeorm';
import {
  type CoreApiTestApp,
  startCoreApi,
} from '../../testing/core-api-test-app';
import { Public } from '../auth/public.decorator';

@Controller('test')
class TestController {
  @Get('platform')
  platform() {
    return { ok: true };
  }

  @Public()
  @Get('public')
  open() {
    return { ok: true };
  }

  @Public()
  @Get('public-2')
  openToo() {
    return { ok: true };
  }
}

const LIMITS = { platform: 5, public: 3, badKey: 3 };

describe('rate limiting у core-api', () => {
  let core: CoreApiTestApp;

  beforeAll(async () => {
    core = await startCoreApi({
      controllers: [TestController],
      limits: LIMITS,
    });
  }, 180_000);

  afterAll(async () => {
    await core?.stop();
  }, 60_000);

  // Тест іде з 127.0.0.1, тобто від «довіреного проксі»: він і називає IP клієнта
  const from = (ip: string, apiKey?: string) => ({
    'x-forwarded-for': ip,
    ...(apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }),
  });
  const status = async (path: string, headers: Record<string, string>) =>
    (await core.get(path, headers)).status;
  const times = async (n: number, send: () => Promise<number>) => {
    const statuses: number[] = [];
    for (let i = 0; i < n; i++) {
      statuses.push(await send());
    }
    return statuses;
  };

  /** Вікно платформи – 1 с. Якщо запити в нього не вклалися, пробує ще раз */
  async function withinOneWindow<T>(send: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 10; attempt++) {
      await sleep(1100); // попереднє вікно точно минуло
      const started = Date.now();
      const result = await send();
      if (Date.now() - started < 900) {
        return result;
      }
    }
    throw new Error('requests are too slow to fit into one window');
  }

  describe('платформа', () => {
    it('понад ліміт – 429 RATE_LIMITED з Retry-After, а за секунду знову 200', async () => {
      const headers = from('10.0.0.1', await core.issue('platform_A'));
      const responses = await withinOneWindow(async () => {
        const all: Response[] = [];
        for (let i = 0; i < 6; i++) {
          all.push(await core.get('/test/platform', headers));
        }
        return all;
      });

      expect(responses.map((r) => r.status)).toEqual([
        200, 200, 200, 200, 200, 429,
      ]);
      expect(responses[5]?.headers.get('retry-after')).toBe('1');
      await expect(responses[5]?.json()).resolves.toEqual({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many requests',
      });

      await sleep(1100);
      expect(await status('/test/platform', headers)).toBe(200);
    }, 30_000);

    it('два ключі однієї платформи ділять ліміт, інша платформа має свій', async () => {
      const [first, second, other] = await Promise.all([
        core.issue('platform_A'),
        core.issue('platform_A'),
        core.issue('platform_B'),
      ]);
      const send = (key: string) => () =>
        status('/test/platform', from('10.0.0.2', key));
      const statuses = await withinOneWindow(async () => [
        ...(await times(5, send(first))),
        ...(await times(1, send(second))),
        ...(await times(1, send(other))),
      ]);

      expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 200]);
    }, 30_000);

    it('ліміт свій у кожної платформи, зміна діє з наступного запиту', async () => {
      const [a, b] = await Promise.all([
        core.issue('platform_A'),
        core.issue('platform_B'),
      ]);
      const send = (key: string) => () =>
        status('/test/platform', from('10.0.0.3', key));

      await core.updatePlatform('platform_A', { requestsPerSecond: 2 });
      expect(
        await withinOneWindow(async () => [
          ...(await times(3, send(a))),
          ...(await times(3, send(b))),
        ]),
      ).toEqual([200, 200, 429, 200, 200, 200]);

      await core.updatePlatform('platform_A', { requestsPerSecond: 5 });
      expect(await withinOneWindow(() => times(6, send(a)))).toEqual([
        200, 200, 200, 200, 200, 429,
      ]);
    }, 60_000);
  });

  describe('публічні маршрути', () => {
    it('ліміт на IP, спільний для всіх маршрутів', async () => {
      const send = (path: string, ip: string) => status(path, from(ip));

      expect(await send('/test/public', '20.0.0.1')).toBe(200);
      expect(await send('/test/public-2', '20.0.0.1')).toBe(200);
      expect(await send('/test/public', '20.0.0.1')).toBe(200);
      const blocked = await core.get('/test/public-2', from('20.0.0.1'));
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(50);

      expect(await send('/test/public', '20.0.0.2')).toBe(200);

      // Лічильник справді в Redis, а не в пам'яті цієї репліки
      const { output } = await core.redis.exec([
        'redis-cli',
        'GET',
        'public:20.0.0.1',
      ]);
      expect(output.trim()).toBe('4');
    });

    it('підроблений початок X-Forwarded-For ліміту не обходить', async () => {
      // Клієнт дописує будь-що, але справжню адресу останньою ставить nginx
      let n = 0;
      const statuses = await times(4, () =>
        status('/test/public', from(`9.9.9.${++n}, 20.0.0.3`)),
      );

      expect(statuses).toEqual([200, 200, 200, 429]);
    });

    it('IPv6: адреси однієї мережі /64 – один клієнт', async () => {
      let n = 0;
      const statuses = await times(4, () =>
        status('/test/public', from(`2001:db8:1:1::${++n}`)),
      );

      expect(statuses).toEqual([200, 200, 200, 429]);
      expect(await status('/test/public', from('2001:db8:1:2::1'))).toBe(200);
    });

    it('/health без ліміту', async () => {
      const statuses = await times(10, () =>
        status('/health/live', from('20.0.0.1')),
      );

      expect(new Set(statuses)).toEqual(new Set([200]));
    });
  });

  describe('неправильні ключі', () => {
    const spyOnLookups = () =>
      jest.spyOn(
        core.app.get<Repository<ApiKeyEntity>>(
          getRepositoryToken(ApiKeyEntity),
          { strict: false },
        ),
        'createQueryBuilder',
      );

    it('після ліміту – 429 без запиту до бази, інші IP не зачеплено', async () => {
      const lookups = spyOnLookups();
      const send = () =>
        status('/test/platform', from('30.0.0.1', generateApiKey()));

      expect(await times(4, send)).toEqual([401, 401, 401, 429]);
      lookups.mockClear();
      const blocked = await core.get(
        '/test/platform',
        from('30.0.0.1', generateApiKey()),
      );

      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(50);
      expect(lookups).not.toHaveBeenCalled();
      lookups.mockRestore();

      expect(
        await status('/test/platform', from('30.0.0.2', generateApiKey())),
      ).toBe(401);
      expect(await status('/test/public', from('30.0.0.1'))).toBe(200);
    });

    it('старий ключ не блокує сервери з новим на тому самому IP', async () => {
      const [oldKey, newKey] = [
        await core.issue('platform_B'),
        await core.issue('platform_B'),
      ];
      const send = (key: string) => () =>
        status('/test/platform', from('30.0.0.3', key));
      expect(await send(oldKey)()).toBe(200);
      expect(await send(newKey)()).toBe(200);

      await core.revoke(oldKey);
      const lookups = spyOnLookups();
      expect(await times(6, send(oldKey))).toEqual([
        401, 401, 401, 429, 429, 429,
      ]);
      expect(lookups).toHaveBeenCalledTimes(4); // далі базу не турбуємо
      lookups.mockRestore();
      expect(await send(newKey)()).toBe(200);
    });
  });

  // Останнім: зупиняє Redis
  it('без Redis: сервіс працює і готовий, ліміти рахуються в пам’яті', async () => {
    const key = await core.issue('platform_A');
    await core.redis.stop();

    expect(await status('/test/platform', from('40.0.0.1', key))).toBe(200);
    expect(await status('/health/ready', from('40.0.0.1'))).toBe(200);
    expect(
      await times(4, () => status('/test/public', from('40.0.0.2'))),
    ).toEqual([200, 200, 200, 429]);
    expect(
      await times(5, () =>
        status('/test/platform', from('40.0.0.3', generateApiKey())),
      ),
    ).toEqual([401, 401, 401, 429, 429]);
  }, 60_000);
});
