import { type EntityManager } from 'typeorm';

/**
 * Поточний час за годинником бази, з точністю до мілісекунди.
 *
 * Для всього, що підписується: реплік багато, а база одна. З різними годинниками ключ міг би
 * виявитися відкликаним раніше, ніж виданим
 */
export async function databaseTime(
  database: Pick<EntityManager, 'query'>,
): Promise<Date> {
  const [row] = await database.query<[{ now: Date }]>(
    'SELECT clock_timestamp()::timestamptz(3) AS now',
  );
  return row.now;
}
