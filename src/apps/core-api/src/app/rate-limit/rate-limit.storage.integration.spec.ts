import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import type { StartedTestContainer } from 'testcontainers';
import { startRedis } from '../../testing/core-api-test-app';
import { RateLimitStorage } from './rate-limit.storage';

describe('RateLimitStorage зі справжнім Redis', () => {
  let redis: StartedTestContainer;
  const opened: RateLimitStorage[] = [];
  const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
  const log = jest.spyOn(Logger.prototype, 'log').mockReturnValue();

  async function open(
    address = { host: redis.getHost(), port: redis.getMappedPort(6379) },
  ): Promise<RateLimitStorage> {
    const storage = new RateLimitStorage(address);
    opened.push(storage);
    await storage.connect();
    return storage;
  }

  const hit = (
    storage: RateLimitStorage,
    key: string,
    ttl = 60_000,
    limit = 3,
  ) => storage.increment(key, ttl, limit, ttl, 'test');

  const cli = async (...command: string[]) =>
    (await redis.exec(['redis-cli', ...command])).output.trim();

  beforeAll(async () => {
    redis = await startRedis();
  }, 120_000);

  beforeEach(() => {
    warn.mockClear();
    log.mockClear();
  });

  afterAll(async () => {
    opened.forEach((storage) => storage.onApplicationShutdown());
    await redis?.stop();
  }, 60_000);

  it('лічильник спільний для реплік, блокує після ліміту', async () => {
    const [a, b] = [await open(), await open()];

    expect(await hit(a, 'shared')).toEqual({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    await hit(b, 'shared');
    expect(await hit(a, 'shared')).toMatchObject({
      totalHits: 3,
      isBlocked: false,
    });
    expect(await hit(b, 'shared')).toEqual({
      totalHits: 4,
      timeToExpire: 60,
      isBlocked: true,
      timeToBlockExpire: 60,
    });
    expect(await hit(a, 'other')).toMatchObject({ totalHits: 1 });
  });

  it('100 одночасних запитів: жоден не загублено, термін життя є', async () => {
    const replicas = [await open(), await open()];
    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        hit(replicas[i % 2] as RateLimitStorage, 'burst'),
      ),
    );

    expect(results.map((r) => r.totalHits).sort((x, y) => x - y)).toEqual(
      Array.from({ length: 100 }, (_, i) => i + 1),
    );
    expect(results.filter((r) => !r.isBlocked)).toHaveLength(3);
    expect(Number(await cli('PTTL', 'burst'))).toBeGreaterThan(0);
  });

  it('вікно фіксоване: нові запити його не продовжують', async () => {
    const storage = await open();
    await hit(storage, 'window', 1000);
    await sleep(700);
    expect(await hit(storage, 'window', 1000)).toMatchObject({ totalHits: 2 });
    await sleep(500); // 1,2 с від першого запиту, але лише 0,5 с від другого

    expect(await hit(storage, 'window', 1000)).toMatchObject({ totalHits: 1 });
  });

  it('blockedFor показує стан і не змінює лічильник', async () => {
    const storage = await open();
    expect(await storage.blockedFor('peek', 3)).toBe(0);
    for (let i = 0; i < 3; i++) {
      await hit(storage, 'peek');
    }
    expect(await storage.blockedFor('peek', 3)).toBe(0); // рівно ліміт – ще можна
    await hit(storage, 'peek');

    expect(await storage.blockedFor('peek', 3)).toBe(60);
    expect(await cli('GET', 'peek')).toBe('4');
  });

  it('Redis завис: відповідь швидка, рахунок іде в пам’яті, потім повертається', async () => {
    const storage = await open();
    await hit(storage, 'hang');
    await cli('CLIENT', 'PAUSE', '1000', 'ALL');

    const started = Date.now();
    expect(await hit(storage, 'hang')).toMatchObject({ totalHits: 1 }); // пам'ять – з нуля
    expect(Date.now() - started).toBeLessThan(800);

    // Далі Redis не питаємо взагалі, тому й 200 мс уже не чекаємо
    const next = Date.now();
    for (let i = 0; i < 20; i++) {
      await hit(storage, 'hang');
    }
    expect(Date.now() - next).toBeLessThan(150);
    expect(await hit(storage, 'hang')).toMatchObject({ isBlocked: true });
    expect(await storage.blockedFor('hang', 3)).toBe(60);
    expect(await storage.blockedFor('unknown', 3)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1); // одне попередження, а не на кожен запит

    await sleep(2500);
    const before = Number(await cli('GET', 'hang'));
    expect((await hit(storage, 'hang')).totalHits).toBe(before + 1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Redis is back'));
  }, 20_000);

  it('з’єднання розірвано: запити проходять, рахунок повертається в Redis', async () => {
    const storage = await open();
    await hit(storage, 'cut', 60_000, 100);
    await cli('CLIENT', 'KILL', 'TYPE', 'normal');
    for (let i = 0; i < 5; i++) {
      await hit(storage, 'cut', 60_000, 100);
    }

    await sleep(2500);
    const before = Number(await cli('GET', 'cut'));
    expect((await hit(storage, 'cut', 60_000, 100)).totalHits).toBe(before + 1);
  });

  it('Redis недоступний від самого старту: сервіс стартує і рахує в пам’яті', async () => {
    const storage = await open({ host: '127.0.0.1', port: 1 });

    for (let i = 0; i < 3; i++) {
      expect(await hit(storage, 'down')).toMatchObject({ isBlocked: false });
    }
    expect(await hit(storage, 'down')).toMatchObject({ isBlocked: true });

    await sleep(2100); // час знову спитати Redis: невдача, але попередження вже було
    expect(await hit(storage, 'down')).toMatchObject({ isBlocked: true });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
