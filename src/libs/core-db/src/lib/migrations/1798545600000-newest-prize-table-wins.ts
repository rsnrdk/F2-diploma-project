import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Діє найновіша версія з тих, чий active_from уже настав (03, крок 7).
 *
 * Тому дві версії можуть мати однаковий active_from: так виправляють помилку в запланованій
 * версії, не чіпаючи її рядка. Порядок задає version, і саме вона тепер унікальна в межах моделі
 */
export class NewestPrizeTableWins1798545600000 implements MigrationInterface {
  readonly name = 'NewestPrizeTableWins1798545600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Нове обмеження – ще й індекс для пошуку версій моделі, як було старе
    await queryRunner.query(`
      ALTER TABLE prize_tables
        DROP CONSTRAINT prize_tables_active_from_unique,
        ADD CONSTRAINT prize_tables_version_unique
          UNIQUE (platform_id, game_id, version)
    `);
  }

  /** Не спрацює, якщо версії з однаковим active_from уже є: старе правило їх не допускало */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE prize_tables
        DROP CONSTRAINT prize_tables_version_unique,
        ADD CONSTRAINT prize_tables_active_from_unique
          UNIQUE (platform_id, game_id, active_from)
    `);
  }
}
