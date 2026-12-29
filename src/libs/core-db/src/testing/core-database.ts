import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { DataSource } from 'typeorm';
import {
  type CoreDbConnection,
  coreDataSourceOptions,
} from '../lib/data-source-options';
import { CORE_MIGRATIONS } from '../lib/migrations';

// Та сама версія, що й в infra/compose/compose.yaml
const IMAGE = 'postgres:18.7-alpine';
const INIT_SCRIPTS = join(__dirname, '../../../../infra/postgres/init');

export type DbRole = 'core_owner' | 'core_api' | 'onboarding' | 'draws_app';

export interface CoreTestDatabase {
  /** Параметри з'єднання – щоб під'єднати до бази цілий застосунок */
  connection(role: DbRole, database?: string): CoreDbConnection;
  /** Нове з'єднання від імені ролі. Закриває його stop(). Власникові відомі всі міграції або задані */
  connect(
    role: DbRole,
    database?: string,
    migrations?: typeof CORE_MIGRATIONS,
  ): Promise<DataSource>;
  stop(): Promise<void>;
}

/**
 * Справжній PostgreSQL у тимчасовому контейнері, порожній, без міграцій.
 * Ролі й бази створює той самий init-скрипт, що й у compose, тож тести перевіряють і його
 */
export async function startCoreDatabase(): Promise<CoreTestDatabase> {
  // Нові паролі щоразу: переплутані ролі не під'єднаються
  const passwords: Record<DbRole, string> = {
    core_owner: randomBytes(16).toString('hex'),
    core_api: randomBytes(16).toString('hex'),
    onboarding: randomBytes(16).toString('hex'),
    draws_app: randomBytes(16).toString('hex'),
  };

  const container = await new PostgreSqlContainer(IMAGE)
    .withUsername('postgres')
    .withDatabase('postgres')
    .withPassword(randomBytes(16).toString('hex'))
    .withEnvironment({
      CORE_OWNER_DB_PASSWORD: passwords.core_owner,
      CORE_API_DB_PASSWORD: passwords.core_api,
      ONBOARDING_DB_PASSWORD: passwords.onboarding,
      DRAWS_DB_PASSWORD: passwords.draws_app,
    })
    .withCopyDirectoriesToContainer([
      { source: INIT_SCRIPTS, target: '/docker-entrypoint-initdb.d' },
    ])
    .start();

  const connection = (role: DbRole, database = 'core'): CoreDbConnection => ({
    host: container.getHost(),
    port: container.getPort(),
    database,
    username: role,
    password: passwords[role],
    applicationName: `test-${role}`,
  });

  const opened: DataSource[] = [];
  let stopping: Promise<unknown> | undefined;
  return {
    connection,
    async connect(role, database, migrations = CORE_MIGRATIONS) {
      const dataSource = new DataSource({
        ...coreDataSourceOptions(connection(role, database)),
        migrations: role === 'core_owner' ? migrations : [],
      });
      await dataSource.initialize();
      opened.push(dataSource);
      return dataSource;
    },
    async stop() {
      // Повторний виклик безпечний: тест може зупинити базу сам, щоб перевірити відмову
      stopping ??= Promise.all(
        opened.map((dataSource) => dataSource.destroy()),
      ).then(() => container.stop());
      await stopping;
    },
  };
}
