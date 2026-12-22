import { CORE_MIGRATIONS, coreDataSourceOptions } from '@pfaas/core-db';
import { DataSource } from 'typeorm';

/*
 * Застосовує нові міграції до бази core. Повторний запуск нічого не змінює.
 *   npx nx run core-migrate:run
 * Окрема програма, а не крок старту сервісів: сервіси не мають прав змінювати таблиці.
 */

// За замовчуванням – PostgreSQL з infra/compose. 127.0.0.1, а не localhost:
// на Windows localhost спершу означає ::1, а порт відкрито лише на IPv4
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 5433;

async function migrate(): Promise<void> {
  const password = process.env['CORE_OWNER_DB_PASSWORD'];
  if (!password) {
    throw new Error(
      'CORE_OWNER_DB_PASSWORD is not set (see infra/compose/.env.example)',
    );
  }

  const dataSource = new DataSource({
    ...coreDataSourceOptions({
      host: process.env['CORE_DB_HOST'] || DEFAULT_HOST,
      port: Number(process.env['CORE_DB_PORT'] || DEFAULT_PORT),
      database: process.env['CORE_DB_NAME'] || 'core',
      username: 'core_owner',
      password,
      applicationName: 'core-migrate',
    }),
    migrations: CORE_MIGRATIONS,
  });
  await dataSource.initialize();

  try {
    // Кожна міграція – у власній транзакції: або вся, або нічого
    const applied = await dataSource.runMigrations({ transaction: 'each' });
    for (const { name } of applied) {
      console.log(`Застосовано: ${name}`);
    }
    if (applied.length === 0) {
      console.log('Нових міграцій немає');
    }
  } finally {
    await dataSource.destroy();
  }
}

migrate().catch((error: unknown) => {
  console.error('Міграцію не виконано:', error);
  process.exitCode = 1;
});
