import type { INestApplication, Type } from '@nestjs/common';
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
import { startVault, type VaultTestServer } from '@pfaas/key-store/testing';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { AppModule } from '../app/app.module';

export interface CoreApiTestApp {
  readonly app: INestApplication;
  readonly database: CoreTestDatabase;
  readonly redis: StartedTestContainer;
  readonly vault: VaultTestServer;
  /** Видає ключ так, як це робить onboarding-service */
  issue(platformId: string): Promise<string>;
  revoke(apiKey: string): Promise<void>;
  /** Змінює платформу в базі так, як це робить onboarding-service */
  updatePlatform(
    platformId: string,
    changes: Partial<PlatformEntity>,
  ): Promise<void>;
  get(path: string, headers?: Record<string, string>): Promise<Response>;
  put(
    path: string,
    body: unknown,
    headers?: Record<string, string>,
  ): Promise<Response>;
  stop(): Promise<void>;
}

/** Та сама версія, що в infra/compose */
export function startRedis(): Promise<StartedTestContainer> {
  return new GenericContainer('redis:8.12-alpine')
    .withExposedPorts(6379)
    .start();
}

/** Цілий core-api зі справжніми PostgreSQL, Redis і Vault та платформами platform_A і platform_B */
export async function startCoreApi(options: {
  controllers: Type[];
  limits: { platform: number; public: number; badKey: number };
}): Promise<CoreApiTestApp> {
  const [database, redis, vault] = await Promise.all([
    startCoreDatabase(),
    startRedis(),
    startVault(),
  ]);
  const owner = await database.connect('core_owner');
  await owner.runMigrations({ transaction: 'each' });
  const onboarding = await database.connect('onboarding');
  const platforms = onboarding.getRepository(PlatformEntity);
  const requestsPerSecond = options.limits.platform;
  await platforms.insert([
    { platformId: 'platform_A', name: 'A', requestsPerSecond },
    { platformId: 'platform_B', name: 'B', requestsPerSecond },
  ]);

  const { host, port, password } = database.connection('core_api');
  Object.assign(process.env, {
    CORE_DB_HOST: host,
    CORE_DB_PORT: String(port),
    CORE_API_DB_PASSWORD: password,
    CORE_REDIS_HOST: redis.getHost(),
    CORE_REDIS_PORT: String(redis.getMappedPort(6379)),
    RATE_LIMIT_PUBLIC_PER_MINUTE: String(options.limits.public),
    RATE_LIMIT_BAD_KEY_PER_MINUTE: String(options.limits.badKey),
    ...(await vault.envFor('core-api')),
  });

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers,
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();

  const apiKeys = onboarding.getRepository(ApiKeyEntity);
  const keyHash = (apiKey: string) => hashApiKey(apiKey) as string;
  return {
    app,
    database,
    redis,
    vault,
    async issue(platformId) {
      const apiKey = generateApiKey();
      await apiKeys.insert({
        platformId,
        label: 'test',
        keyHash: keyHash(apiKey),
      });
      return apiKey;
    },
    async revoke(apiKey) {
      await apiKeys.update(
        { keyHash: keyHash(apiKey) },
        { revokedAt: () => 'now()' },
      );
    },
    async updatePlatform(platformId, changes) {
      await platforms.update({ platformId }, changes);
    },
    get: (path, headers = {}) => fetch(baseUrl + path, { headers }),
    put: (path, body, headers = {}) =>
      fetch(baseUrl + path, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    async stop() {
      await app.close();
      await Promise.all([database.stop(), redis.stop(), vault.stop()]);
    },
  };
}
