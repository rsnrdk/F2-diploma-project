import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Політика платформи (04, крок 5) і ліміт запитів (11 §8).
 *
 * Політику в межах стель змінює сама платформа через core-api, стелі й ліміт запитів –
 * лише адміністратор PFaaS через onboarding-service. Це тримають права на колонки: навіть
 * зламаний core-api стель не підніме
 */
export class AddPlatformLimits1798459200000 implements MigrationInterface {
  readonly name = 'AddPlatformLimits1798459200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Крайні значення самих стель – від одруківки адміністратора на зайвий нуль.
    // 30 днів: стільки щонайменше лишається сертифікату, коли спрацьовує тривога (11 §9),
    // а новий ключ має з'явитися з запасом, не меншим за maxAge (02)
    await queryRunner.query(`
      ALTER TABLE platforms
        ADD COLUMN requests_per_second integer NOT NULL DEFAULT 100,
        ADD CONSTRAINT platforms_requests_per_second_range
          CHECK (requests_per_second BETWEEN 1 AND 10000),
        ADD CONSTRAINT platforms_max_rolls_limit_ceiling
          CHECK (max_rolls_limit <= 1000000),
        ADD CONSTRAINT platforms_max_age_limit_ceiling
          CHECK (max_age_seconds_limit <= 2592000)
    `);

    await queryRunner.query(
      `GRANT UPDATE (max_rolls, max_age_seconds) ON platforms TO core_api`,
    );
    await queryRunner.query(
      `GRANT UPDATE (requests_per_second) ON platforms TO onboarding`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `REVOKE UPDATE (max_rolls, max_age_seconds) ON platforms FROM core_api`,
    );
    // Разом із колонкою зникають її обмеження і права
    await queryRunner.query(`
      ALTER TABLE platforms
        DROP CONSTRAINT platforms_max_age_limit_ceiling,
        DROP CONSTRAINT platforms_max_rolls_limit_ceiling,
        DROP COLUMN requests_per_second
    `);
  }
}
