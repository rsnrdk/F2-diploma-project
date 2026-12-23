import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type ThrottlerStorage,
  ThrottlerStorageService,
} from '@nestjs/throttler';
import { Redis } from 'ioredis';

type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

/** Скільки чекати на відповідь Redis: довше тримати запит платформи не варто */
const COMMAND_TIMEOUT_MS = 200;
/** Після збою стільки часу рахуємо в пам'яті, не питаючи Redis */
const REDIS_PAUSE_MS = 2000;

// Redis виконує скрипт цілком, тому лічильник без терміну життя лишитися не може.
// Термін ставить лише перший запит: вікно фіксоване, наступні його не продовжують
const HIT_SCRIPT = `
  local hits = redis.call('INCR', KEYS[1])
  if hits == 1 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
  end
  return { hits, redis.call('PTTL', KEYS[1]) }`;

const PEEK_SCRIPT = `
  return { tonumber(redis.call('GET', KEYS[1]) or '0'), redis.call('PTTL', KEYS[1]) }`;

/**
 * Лічильники запитів у redis-core, спільні для всіх реплік.
 *
 * Redis не на критичному шляху (11 §4): якщо він упав чи завис, репліка тимчасово рахує
 * сама, у пам'яті. Ліміт тоді менш точний (свій у кожної репліки), але запити проходять
 */
export class RateLimitStorage
  implements ThrottlerStorage, OnApplicationShutdown
{
  private readonly logger = new Logger(RateLimitStorage.name);
  private readonly memory = new ThrottlerStorageService();
  private readonly redis: Redis;

  private redisFailed = false;
  private skipRedisUntil = 0;

  constructor(address: { host: string; port: number }) {
    this.redis = new Redis({
      ...address,
      connectionName: 'core-api',
      lazyConnect: true,
      connectTimeout: 1000,
      commandTimeout: COMMAND_TIMEOUT_MS,
      // З'єднання «є», але мовчить (мережа зникла без розриву) – відкриваємо нове
      socketTimeout: 2000,
      retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
      // Немає з'єднання – помилка одразу, без черги й повторів: у нас є запасний варіант
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    });
    // Без обробника ioredis пише кожну невдалу спробу з'єднання в stderr.
    // Про збій повідомляє withFallback, один раз
    this.redis.on('error', () => undefined);
  }

  /** Чекає на перше з'єднання. Якщо Redis недоступний, сервіс однаково стартує */
  async connect(): Promise<void> {
    await this.redis.connect().catch((error: unknown) => this.onFailure(error));
  }

  /**
   * +1 до лічильника. blockDuration не використовуємо: блокування діє до кінця вікна.
   * Час у відповіді – у секундах, як того чекає ThrottlerGuard
   */
  increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    return this.withFallback(
      async () => {
        const [hits, ttlLeft] = await this.run(HIT_SCRIPT, key, ttl);
        const isBlocked = hits > limit;
        return {
          totalHits: hits,
          timeToExpire: toSeconds(ttlLeft),
          isBlocked,
          timeToBlockExpire: isBlocked ? toSeconds(ttlLeft) : 0,
        };
      },
      () =>
        this.memory.increment(key, ttl, limit, blockDuration, throttlerName),
    );
  }

  /** Скільки секунд ключ іще заблокований (0 – не заблокований). Лічильника не змінює */
  blockedFor(key: string, limit: number): Promise<number> {
    return this.withFallback(
      async () => {
        const [hits, ttlLeft] = await this.run(PEEK_SCRIPT, key);
        return hits > limit ? toSeconds(ttlLeft) : 0;
      },
      async () => {
        const record = this.memory.storage.get(key);
        return record?.isBlocked && record.blockExpiresAt > Date.now()
          ? toSeconds(record.blockExpiresAt - Date.now())
          : 0;
      },
    );
  }

  onApplicationShutdown(): void {
    this.redis.disconnect();
    this.memory.onApplicationShutdown();
  }

  private async run(
    script: string,
    key: string,
    ...args: number[]
  ): Promise<[number, number]> {
    return (await this.redis.eval(script, 1, key, ...args)) as [number, number];
  }

  private async withFallback<T>(
    viaRedis: () => Promise<T>,
    inMemory: () => Promise<T>,
  ): Promise<T> {
    if (Date.now() < this.skipRedisUntil) {
      return inMemory();
    }
    if (this.redisFailed) {
      // Чи Redis ожив, перевіряє один запит. Решта тим часом рахується в пам'яті
      this.skipRedisUntil = Date.now() + REDIS_PAUSE_MS;
    }

    try {
      const result = await viaRedis();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure(error);
      return inMemory();
    }
  }

  private onSuccess(): void {
    if (this.redisFailed) {
      this.redisFailed = false;
      this.skipRedisUntil = 0;
      this.logger.log('Redis is back, rate limits are shared again');
    }
  }

  private onFailure(error: unknown): void {
    this.skipRedisUntil = Date.now() + REDIS_PAUSE_MS;
    if (!this.redisFailed) {
      this.redisFailed = true;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Redis failed, counting in memory: ${reason}`);
    }
  }
}

/** Адреса redis-core. За замовчуванням – з infra/compose */
export function redisAddressFromEnv(): { host: string; port: number } {
  return {
    host: process.env['CORE_REDIS_HOST'] || '127.0.0.1',
    port: Number(process.env['CORE_REDIS_PORT'] || '6379'),
  };
}

function toSeconds(milliseconds: number): number {
  return Math.max(1, Math.ceil(milliseconds / 1000));
}
