import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Платформи, API-ключі, сертифіковані ключі, конфігурації (Ф2).
 *
 * Обмеження мають власні назви: за назвою видно, яке правило порушено.
 * timestamptz(3) – мілісекунди, як у Date і в підписаних даних (02, правило 4): із
 * мікросекундами прочитаний час відрізнявся б від підписаного
 */
export class CreateCoreSchema1797940800000 implements MigrationInterface {
  // Явна назва: мініфікатор може перейменувати клас, а в базі вона має бути сталою
  readonly name = 'CreateCoreSchema1797940800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Формат platform_id – частина keyId, а той – частина шляху у Vault (10 §3, §8)
    await queryRunner.query(`
      CREATE TABLE platforms (
        platform_id           text PRIMARY KEY,
        name                  text NOT NULL,
        max_rolls             integer NOT NULL DEFAULT 1000,
        max_age_seconds       integer NOT NULL DEFAULT 86400,
        max_rolls_limit       integer NOT NULL DEFAULT 10000,
        max_age_seconds_limit integer NOT NULL DEFAULT 604800,
        created_at            timestamptz(3) NOT NULL DEFAULT now(),

        CONSTRAINT platforms_id_format
          CHECK (platform_id ~ '^platform_[A-Za-z0-9_-]{1,64}$'),
        CONSTRAINT platforms_name_length
          CHECK (length(name) BETWEEN 1 AND 200),
        -- 04, крок 5: від 1 операції і від 1 години; верхню межу задає PFaaS
        CONSTRAINT platforms_max_rolls_range
          CHECK (max_rolls BETWEEN 1 AND max_rolls_limit),
        CONSTRAINT platforms_max_age_range
          CHECK (max_age_seconds BETWEEN 3600 AND max_age_seconds_limit)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE api_keys (
        api_key_id  uuid PRIMARY KEY DEFAULT uuidv7(),
        platform_id text NOT NULL,
        label       text NOT NULL,
        key_hash    text NOT NULL,
        created_at  timestamptz(3) NOT NULL DEFAULT now(),
        revoked_at  timestamptz(3),

        CONSTRAINT api_keys_platform_fk
          FOREIGN KEY (platform_id) REFERENCES platforms (platform_id),
        CONSTRAINT api_keys_key_hash_unique UNIQUE (key_hash),
        CONSTRAINT api_keys_key_hash_format CHECK (key_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT api_keys_label_length CHECK (length(label) BETWEEN 1 AND 100),
        CONSTRAINT api_keys_revoked_after_created CHECK (revoked_at >= created_at)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX api_keys_platform_idx ON api_keys (platform_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE certified_keys (
        key_id         text PRIMARY KEY,
        platform_id    text NOT NULL,
        key_version    integer NOT NULL,
        public_key     text NOT NULL,
        issued_at      timestamptz(3) NOT NULL,
        valid_until    timestamptz(3) NOT NULL,
        root_signature text NOT NULL,
        revoked_at     timestamptz(3),

        CONSTRAINT certified_keys_platform_fk
          FOREIGN KEY (platform_id) REFERENCES platforms (platform_id),
        -- На цю пару посилається prize_tables: ключ і платформа мають збігатися
        CONSTRAINT certified_keys_key_platform_unique UNIQUE (key_id, platform_id),
        CONSTRAINT certified_keys_public_key_unique UNIQUE (public_key),
        CONSTRAINT certified_keys_key_version_positive CHECK (key_version >= 1),
        CONSTRAINT certified_keys_key_id_format
          CHECK (key_id = platform_id || '_signing_key_v' || key_version),
        CONSTRAINT certified_keys_public_key_format
          CHECK (public_key ~ '^[0-9a-f]{64}$'),
        -- 64 байти в base64 – це 86 символів і "=="
        CONSTRAINT certified_keys_root_signature_format
          CHECK (root_signature ~ '^[A-Za-z0-9+/]{86}==$'),
        CONSTRAINT certified_keys_validity CHECK (valid_until > issued_at),
        CONSTRAINT certified_keys_revoked_after_issued CHECK (revoked_at >= issued_at)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX certified_keys_platform_idx ON certified_keys (platform_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE prize_tables (
        platform_id     text NOT NULL,
        prize_table_id  text NOT NULL,
        game_id         text NOT NULL,
        version         integer NOT NULL,
        payload         text NOT NULL,
        table_hash      text NOT NULL,
        table_signature text NOT NULL,
        key_id          text NOT NULL,
        registered_at   timestamptz(3) NOT NULL,
        active_from     timestamptz(3) NOT NULL,

        -- gameId обирає платформа, тож у двох платформ він може збігтися. Разом із
        -- prize_tables_id_format це не дає й зареєструвати одну версію моделі двічі
        PRIMARY KEY (platform_id, prize_table_id),
        -- Ключ мусить належати тій самій платформі
        CONSTRAINT prize_tables_key_fk
          FOREIGN KEY (key_id, platform_id)
          REFERENCES certified_keys (key_id, platform_id),
        -- Водночас індекс для пошуку версії, чинної на момент операції
        CONSTRAINT prize_tables_active_from_unique
          UNIQUE (platform_id, game_id, active_from),
        CONSTRAINT prize_tables_version_positive CHECK (version >= 1),
        CONSTRAINT prize_tables_game_id_format
          CHECK (game_id ~ '^[A-Za-z0-9_-]{1,64}$'),
        CONSTRAINT prize_tables_id_format
          CHECK (prize_table_id = game_id || '_v' || version),
        -- 03, крок 7: нова версія вмикається щонайменше через 5 хвилин
        CONSTRAINT prize_tables_activation_delay CHECK (
          active_from >= registered_at
          AND (version = 1 OR active_from >= registered_at + interval '5 minutes')
        ),
        CONSTRAINT prize_tables_signature_format
          CHECK (table_signature ~ '^[A-Za-z0-9+/]{86}==$'),
        -- 03, крок 4: хеш рахує сама база, розійтися зі змістом він не може
        CONSTRAINT prize_tables_hash_matches_payload
          CHECK (table_hash = encode(sha256(convert_to(payload, 'UTF8')), 'hex')),
        -- Колонки для пошуку повторюють підписані поля. IS NOT DISTINCT FROM, а не "=":
        -- якщо поля в payload немає, "=" дав би NULL, а CHECK пропускає NULL
        CONSTRAINT prize_tables_columns_match_payload CHECK (
          payload::jsonb @> jsonb_build_object(
            'platformId', platform_id,
            'prizeTableId', prize_table_id,
            'gameId', game_id,
            'version', version
          )
          AND (payload::jsonb ->> 'registeredAt')::timestamptz
            IS NOT DISTINCT FROM registered_at
          AND (payload::jsonb ->> 'activeFrom')::timestamptz
            IS NOT DISTINCT FROM active_from
        )
      )
    `);

    // Права сервісів. Ролі створює infra/postgres/init/01-databases.sh.
    // DELETE немає ні в кого, UPDATE – лише на колонки, які справді змінюються.
    // status і revokedAt не підписані root-ключем (02), тому core-api не може їх писати:
    // інакше зламаний API зробив би відкликаний ключ знову чинним
    await queryRunner.query(`
      GRANT SELECT ON platforms, api_keys, certified_keys, prize_tables TO core_api
    `);
    await queryRunner.query(`GRANT INSERT ON prize_tables TO core_api`);

    await queryRunner.query(`
      GRANT SELECT, INSERT ON platforms, api_keys, certified_keys TO onboarding
    `);
    await queryRunner.query(`
      GRANT UPDATE (name, max_rolls, max_age_seconds, max_rolls_limit, max_age_seconds_limit)
        ON platforms TO onboarding
    `);
    await queryRunner.query(
      `GRANT UPDATE (revoked_at) ON api_keys, certified_keys TO onboarding`,
    );
  }

  /** Лише для розробки: видаляє таблиці разом із даними */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE prize_tables, certified_keys, api_keys, platforms`,
    );
  }
}
