import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type CoreTestDatabase,
  startCoreDatabase,
} from '@pfaas/core-db/testing';
import { startVault, type VaultTestServer } from '@pfaas/key-store/testing';
import type { DataSource } from 'typeorm';
import { AppModule } from '../app/app.module';

export const ADMIN_TOKEN = 'test-admin-token-0123456789-0123456789';

export interface Reply {
  readonly status: number;
  readonly headers: Headers;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly body: any; // у тестах читаємо відповіді без опису типів
}

export interface OnboardingTestApp {
  readonly app: INestApplication;
  readonly database: CoreTestDatabase;
  readonly vault: VaultTestServer;
  /** База від імені власника: поза правами сервісу */
  readonly owner: DataSource;
  /** Запит із токеном адміністратора. headers – замінити або прибрати його */
  request(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>;
  stop(): Promise<void>;
}

/** Застосунок із поточними змінними оточення на вільному порту */
export async function openApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.listen(0, '127.0.0.1');
  return app;
}

/** Для перевірки, що застосунок не стартує: якщо він таки стартував, нічого не лишиться висіти */
export async function openAndCloseApp(): Promise<void> {
  await (await openApp()).close();
}

export async function send(
  app: INestApplication,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = { authorization: `Bearer ${ADMIN_TOKEN}` },
): Promise<Reply> {
  const response = await fetch((await app.getUrl()) + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
  };
}

/** Цілий onboarding-service зі справжніми PostgreSQL і Vault. База порожня */
export async function startOnboarding(): Promise<OnboardingTestApp> {
  const [database, vault] = await Promise.all([
    startCoreDatabase(),
    startVault(),
  ]);
  const owner = await database.connect('core_owner');
  await owner.runMigrations({ transaction: 'each' });

  const { host, port, password } = database.connection('onboarding');
  Object.assign(process.env, {
    CORE_DB_HOST: host,
    CORE_DB_PORT: String(port),
    ONBOARDING_DB_PASSWORD: password,
    ONBOARDING_ADMIN_TOKEN: ADMIN_TOKEN,
    PFAAS_ROOT_PUBLIC_KEY: Buffer.from(vault.rootPublicKey).toString('hex'),
    ...(await vault.envFor('onboarding-service')),
  });
  const app = await openApp();

  return {
    app,
    database,
    vault,
    owner,
    request: (...args) => send(app, ...args),
    async stop() {
      await app.close();
      await Promise.all([database.stop(), vault.stop()]);
    },
  };
}
