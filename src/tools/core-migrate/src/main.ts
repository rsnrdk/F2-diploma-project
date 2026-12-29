import {
  CORE_MIGRATIONS,
  coreDataSourceOptions,
  coreDbConnectionFromEnv,
} from '@pfaas/core-db';
import { DataSource } from 'typeorm';

/*
 * Застосовує нові міграції до бази core. Повторний запуск нічого не змінює.
 *   npx nx run core-migrate:run
 * Окрема програма, а не крок старту сервісів: сервіси не мають прав змінювати таблиці.
 */

async function migrate(): Promise<void> {
  const dataSource = new DataSource({
    ...coreDataSourceOptions(
      coreDbConnectionFromEnv('core_owner', 'core-migrate'),
    ),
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
