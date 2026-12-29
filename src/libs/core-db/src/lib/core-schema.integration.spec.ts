import {
  canonicalHashHex,
  canonicalJson,
  configHashHex,
  type JsonObject,
} from '@pfaas/crypto-core';
import { PRIZE_TABLE, PRIZE_TABLE_HASH } from '@pfaas/test-vectors';
import { type DataSource, QueryFailedError } from 'typeorm';
import {
  type CoreTestDatabase,
  type DbRole,
  startCoreDatabase,
} from '../testing/core-database';
import { ApiKeyEntity } from './entities/api-key.entity';
import { CertifiedKeyEntity } from './entities/certified-key.entity';
import { PlatformEntity } from './entities/platform.entity';
import { PrizeTableEntity } from './entities/prize-table.entity';
import { CORE_MIGRATIONS } from './migrations';

const TABLES = ['api_keys', 'certified_keys', 'platforms', 'prize_tables'];
const PERMISSION_DENIED = '42501';

const ISSUED_AT = new Date('2026-09-17T08:00:00.123Z');
const SIGNATURE = `${'A'.repeat(86)}==`;
const hex = (character: string) => character.repeat(64);

function certifiedKey(platformId: string, version: number, publicKey: string) {
  return {
    keyId: `${platformId}_signing_key_v${version}`,
    platformId,
    keyVersion: version,
    publicKey,
    issuedAt: ISSUED_AT,
    validUntil: new Date('2027-09-17T08:00:00.123Z'),
    rootSignature: SIGNATURE,
    revokedAt: null,
  };
}

/** Рядок prize_tables, узгоджений із payload. overrides змінюють самі підписані поля */
function prizeTable(overrides: JsonObject = {}) {
  const table: JsonObject = { ...PRIZE_TABLE, ...overrides };
  return {
    platformId: table['platformId'] as string,
    prizeTableId: table['prizeTableId'] as string,
    gameId: table['gameId'] as string,
    version: table['version'] as number,
    payload: canonicalJson(table),
    tableHash: canonicalHashHex(table),
    tableSignature: SIGNATURE,
    keyId: `${table['platformId'] as string}_signing_key_v1`,
    registeredAt: new Date(table['registeredAt'] as string),
    activeFrom: new Date(table['activeFrom'] as string),
  };
}

/** Код помилки PostgreSQL і назва обмеження, яке порушено */
async function failureOf(
  action: Promise<unknown>,
): Promise<{ code?: string; constraint?: string }> {
  const error: unknown = await action.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof QueryFailedError)) {
    throw new Error(`expected a database error, got ${String(error)}`);
  }
  return error.driverError as { code?: string; constraint?: string };
}

describe('Схема бази core', () => {
  let database: CoreTestDatabase;
  let owner: DataSource;
  let coreApi: DataSource;
  let onboarding: DataSource;

  const tableNames = async () =>
    (
      await owner.query<{ name: string }[]>(
        `SELECT table_name AS name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name <> 'migrations' ORDER BY 1`,
      )
    ).map(({ name }) => name);

  beforeAll(async () => {
    database = await startCoreDatabase();
    owner = await database.connect('core_owner');
    coreApi = await database.connect('core_api');
    onboarding = await database.connect('onboarding');
  }, 180_000); // першого разу ще й завантажується образ

  afterAll(async () => {
    await database?.stop();
  }, 60_000);

  // Перший тест: далі всі працюють на схемі, яку він лишає
  it('міграції: застосувати, скасувати всі, застосувати знову; повтор нічого не робить', async () => {
    await owner.runMigrations({ transaction: 'each' });
    expect(await tableNames()).toEqual(TABLES);

    for (let i = 0; i < CORE_MIGRATIONS.length; i++) {
      await owner.undoLastMigration({ transaction: 'each' });
    }
    expect(await tableNames()).toEqual([]);

    await expect(
      owner.runMigrations({ transaction: 'each' }),
    ).resolves.toHaveLength(CORE_MIGRATIONS.length);
    await expect(
      owner.runMigrations({ transaction: 'each' }),
    ).resolves.toHaveLength(0);
    expect(await tableNames()).toEqual(TABLES);
  });

  it('скасування кожної міграції повертає схему точно до неї', async () => {
    const schema = async () =>
      JSON.stringify(
        await owner.query<object[]>(
          `SELECT attrelid::regclass::text AS table, attname::text AS name, attacl::text AS rule
             FROM pg_attribute JOIN pg_class ON attrelid = pg_class.oid
            WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
              AND attnum > 0 AND NOT attisdropped
           UNION ALL
           SELECT conrelid::regclass::text, conname::text, pg_get_constraintdef(oid)
             FROM pg_constraint WHERE connamespace = 'public'::regnamespace
           UNION ALL
           SELECT tablename::text, indexname::text, indexdef
             FROM pg_indexes WHERE schemaname = 'public'
           ORDER BY 1, 2, 3`,
        ),
      );
    const undo = () => owner.undoLastMigration({ transaction: 'each' });

    // Схема після кожної міграції, якщо застосовувати їх по одній
    for (let i = 0; i < CORE_MIGRATIONS.length; i++) await undo();
    const expected: string[] = [];
    for (let count = 1; count <= CORE_MIGRATIONS.length; count++) {
      const partial = await database.connect(
        'core_owner',
        'core',
        CORE_MIGRATIONS.slice(0, count),
      );
      await partial.runMigrations({ transaction: 'each' });
      expected.push(await schema());
    }
    expect(new Set(expected).size).toBe(CORE_MIGRATIONS.length);

    for (const previous of expected.slice(0, -1).reverse()) {
      await undo();
      expect(await schema()).toBe(previous);
    }

    // Лишилася сама перша міграція. База, де платформи вже є: вони отримують
    // значення за замовчуванням
    await owner.query(
      `INSERT INTO platforms (platform_id, name) VALUES ('platform_old', 'Old')`,
    );
    await owner.runMigrations({ transaction: 'each' });
    await expect(
      owner
        .getRepository(PlatformEntity)
        .findOneByOrFail({ platformId: 'platform_old' }),
    ).resolves.toMatchObject({ requestsPerSecond: 100, maxRolls: 1000 });
    await owner.query('DELETE FROM platforms');
  });

  it('колонки в класах і в базі однакові: назва, тип, NULL, DEFAULT', async () => {
    const inDatabase = await owner.query<object[]>(
      `SELECT table_name AS table, column_name AS column, is_nullable = 'YES' AS nullable,
              data_type AS type, column_default IS NOT NULL AS "hasDefault"
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name <> 'migrations'`,
    );
    const inCode = owner.entityMetadatas.flatMap((entity) =>
      entity.columns.map((column) => ({
        table: entity.tableName,
        column: column.databaseName,
        nullable: column.isNullable,
        type: column.type,
        hasDefault: column.default !== undefined,
      })),
    );

    expect(inCode).toHaveLength(inDatabase.length);
    expect(inCode).toEqual(expect.arrayContaining(inDatabase));
  });

  describe('шлях нової платформи', () => {
    it('onboarding: платформа, API-ключ, сертифікований ключ', async () => {
      const platforms = onboarding.getRepository(PlatformEntity);
      await platforms.insert([
        { platformId: 'platform_A', name: 'Платформа A' },
        { platformId: 'platform_B', name: 'Платформа B' },
      ]);
      const platform = await platforms.findOneByOrFail({
        platformId: 'platform_A',
      });
      // Значення за замовчуванням – з 04, крок 5
      expect(platform).toMatchObject({
        maxRolls: 1000,
        maxAgeSeconds: 24 * 3600,
        maxRollsLimit: 10_000,
        maxAgeSecondsLimit: 7 * 24 * 3600,
        requestsPerSecond: 100, // 11 §8
      });

      const apiKeys = onboarding.getRepository(ApiKeyEntity);
      await apiKeys.insert({
        platformId: 'platform_A',
        label: 'production',
        keyHash: hex('a'),
      });
      const apiKey = await apiKeys.findOneByOrFail({ keyHash: hex('a') });
      expect(apiKey.apiKeyId).toMatch(/^[0-9a-f-]{36}$/);
      expect(apiKey.revokedAt).toBeNull();

      const keys = onboarding.getRepository(CertifiedKeyEntity);
      await keys.insert([
        certifiedKey('platform_A', 1, hex('1')),
        certifiedKey('platform_B', 1, hex('2')),
      ]);
    });

    it('core-api читає сертифікат: час той самий до мілісекунди', async () => {
      const key = await coreApi
        .getRepository(CertifiedKeyEntity)
        .findOneByOrFail({ keyId: 'platform_A_signing_key_v1' });

      expect(key).toEqual(certifiedKey('platform_A', 1, hex('1')));
      expect(key.issuedAt.toISOString()).toBe('2026-09-17T08:00:00.123Z');
    });

    it('core-api реєструє конфігурацію з 03; прочитана має той самий хеш', async () => {
      const tables = coreApi.getRepository(PrizeTableEntity);
      await tables.insert(prizeTable());
      const stored = await tables.findOneByOrFail({
        platformId: 'platform_A',
        prizeTableId: 'prizes_testname_v1',
      });

      expect(stored).toEqual(prizeTable());
      expect(configHashHex(JSON.parse(stored.payload) as JsonObject)).toBe(
        PRIZE_TABLE_HASH,
      );
    });

    it('дві платформи можуть мати модель з однаковим gameId', async () => {
      await coreApi
        .getRepository(PrizeTableEntity)
        .insert(prizeTable({ platformId: 'platform_B' }));

      await expect(
        coreApi
          .getRepository(PrizeTableEntity)
          .countBy({ prizeTableId: 'prizes_testname_v1' }),
      ).resolves.toBe(2);
    });
  });

  describe('база відхиляє неправильні дані', () => {
    const platform = { platformId: 'platform_C', name: 'C' };
    it.each<[string, Partial<PlatformEntity>]>([
      ['platforms_id_format', { platformId: 'root_signing_key' }],
      ['platforms_id_format', { platformId: 'platform_C/config' }],
      ['platforms_id_format', { platformId: 'platform_C\n' }],
      ['platforms_name_length', { name: '' }],
      ['platforms_max_rolls_range', { maxRolls: 0 }],
      ['platforms_max_rolls_range', { maxRolls: 10_001 }],
      ['platforms_max_age_range', { maxAgeSeconds: 3599 }],
      ['platforms_max_age_range', { maxAgeSeconds: 604_801 }],
      ['platforms_max_rolls_limit_ceiling', { maxRollsLimit: 1_000_001 }],
      ['platforms_max_age_limit_ceiling', { maxAgeSecondsLimit: 2_592_001 }],
      ['platforms_requests_per_second_range', { requestsPerSecond: 0 }],
      ['platforms_requests_per_second_range', { requestsPerSecond: 10_001 }],
    ])('%s: %j', async (constraint, wrong) => {
      const insert = onboarding
        .getRepository(PlatformEntity)
        .insert({ ...platform, ...wrong });

      expect((await failureOf(insert)).constraint).toBe(constraint);
    });

    it('граничні дозволені значення приймаються, межу можна розширити (04, крок 5)', async () => {
      await onboarding.getRepository(PlatformEntity).insert([
        {
          platformId: 'platform_min',
          name: 'M',
          maxRolls: 1,
          maxAgeSeconds: 3600,
          requestsPerSecond: 1,
        },
        {
          platformId: 'platform_draws',
          name: 'Draws',
          maxRolls: 200_000,
          maxRollsLimit: 200_000,
          maxAgeSeconds: 604_800,
        },
        {
          platformId: 'platform_max',
          name: 'X',
          maxRollsLimit: 1_000_000,
          maxAgeSecondsLimit: 30 * 24 * 3600,
          requestsPerSecond: 10_000,
        },
      ]);

      await expect(
        coreApi.getRepository(PlatformEntity).countBy({ name: 'Draws' }),
      ).resolves.toBe(1);
    });

    const apiKey = {
      platformId: 'platform_A',
      label: 'test',
      keyHash: hex('b'),
    };
    it.each<[string, Partial<ApiKeyEntity>]>([
      ['api_keys_platform_fk', { platformId: 'platform_ghost' }],
      ['api_keys_key_hash_unique', { keyHash: hex('a') }],
      ['api_keys_key_hash_format', { keyHash: hex('B') }],
      ['api_keys_label_length', { label: '' }],
      ['api_keys_revoked_after_created', { revokedAt: new Date(0) }],
    ])('%s: %j', async (constraint, wrong) => {
      const insert = onboarding
        .getRepository(ApiKeyEntity)
        .insert({ ...apiKey, ...wrong });

      expect((await failureOf(insert)).constraint).toBe(constraint);
    });

    const key = certifiedKey('platform_A', 2, hex('3'));
    it.each<[string, Partial<CertifiedKeyEntity>]>([
      [
        'certified_keys_platform_fk',
        certifiedKey('platform_ghost', 1, hex('3')),
      ],
      ['certified_keys_public_key_unique', { publicKey: hex('1') }],
      ['certified_keys_public_key_format', { publicKey: SIGNATURE }],
      ['certified_keys_key_id_format', { platformId: 'platform_B' }],
      ['certified_keys_key_id_format', { keyVersion: 3 }],
      [
        'certified_keys_key_version_positive',
        certifiedKey('platform_A', 0, hex('3')),
      ],
      ['certified_keys_root_signature_format', { rootSignature: 'vault:v1:' }],
      ['certified_keys_validity', { validUntil: ISSUED_AT }],
      ['certified_keys_revoked_after_issued', { revokedAt: new Date(0) }],
    ])('%s: %j', async (constraint, wrong) => {
      const insert = onboarding
        .getRepository(CertifiedKeyEntity)
        .insert({ ...key, ...wrong });

      expect((await failureOf(insert)).constraint).toBe(constraint);
    });

    // Правильна друга версія: від неї відштовхуються приклади нижче
    const v2 = {
      prizeTableId: 'prizes_testname_v2',
      version: 2,
      registeredAt: '2026-09-30T23:55:00.000Z',
      activeFrom: '2026-10-01T00:00:00.000Z',
    };
    it.each<[string, string, Partial<PrizeTableEntity>]>([
      [
        'prize_tables_key_fk',
        'ключ іншої платформи',
        { ...prizeTable(v2), keyId: 'platform_B_signing_key_v1' },
      ],
      [
        'prize_tables_activation_delay',
        'v2 вмикається на мілісекунду раніше, ніж через 5 хвилин',
        prizeTable({ ...v2, activeFrom: '2026-09-30T23:59:59.999Z' }),
      ],
      [
        'prize_tables_activation_delay',
        'v1 вмикається до реєстрації',
        prizeTable({
          gameId: 'other',
          prizeTableId: 'other_v1',
          activeFrom: '2026-09-17T08:59:59.999Z',
        }),
      ],
      [
        'prize_tables_id_format',
        'номер в ідентифікаторі не збігається з version',
        prizeTable({ ...v2, prizeTableId: 'prizes_testname_v3' }),
      ],
      [
        'prize_tables_game_id_format',
        'gameId зі знаком, небезпечним для URL',
        prizeTable({ ...v2, gameId: 'a/b', prizeTableId: 'a/b_v2' }),
      ],
      [
        'prize_tables_version_positive',
        'версія 0',
        prizeTable({ version: 0, prizeTableId: 'prizes_testname_v0' }),
      ],
      [
        'prize_tables_signature_format',
        'підпис із префіксом Vault',
        { ...prizeTable(v2), tableSignature: `vault:v1:${SIGNATURE}` },
      ],
      [
        'prize_tables_hash_matches_payload',
        'зміст змінено, хеш старий',
        {
          ...prizeTable(v2),
          payload: prizeTable({ ...v2, costOfEntry: 6 }).payload,
        },
      ],
      [
        'prize_tables_columns_match_payload',
        'activeFrom у колонці не той, що підписано',
        {
          ...prizeTable(v2),
          activeFrom: new Date('2026-10-01T00:00:00.001Z'),
        },
      ],
      [
        'prize_tables_columns_match_payload',
        'registeredAt у колонці не той, що підписано',
        {
          ...prizeTable(v2),
          registeredAt: new Date('2026-09-30T23:54:59.999Z'),
        },
      ],
      [
        'prize_tables_columns_match_payload',
        'у payload немає platformId',
        withoutField(prizeTable(v2), 'platformId'),
      ],
      [
        'prize_tables_columns_match_payload',
        'у payload немає activeFrom',
        withoutField(prizeTable(v2), 'activeFrom'),
      ],
    ])('%s: %s', async (constraint, _, row) => {
      const insert = coreApi.getRepository(PrizeTableEntity).insert(row);

      expect((await failureOf(insert)).constraint).toBe(constraint);
    });

    it('правильна друга версія приймається, повторно – ні', async () => {
      const tables = coreApi.getRepository(PrizeTableEntity);
      await tables.insert(prizeTable(v2));

      const repeated = await failureOf(tables.insert(prizeTable(v2)));
      expect(repeated.code).toBe('23505'); // unique_violation
    });

    it('v3 може мати той самий activeFrom, що й v2: так її виправляють (03, крок 7)', async () => {
      await coreApi
        .getRepository(PrizeTableEntity)
        .insert(
          prizeTable({ ...v2, version: 3, prizeTableId: 'prizes_testname_v3' }),
        );
    });
  });

  describe('права ролей', () => {
    // Повний перелік, а не вибірка: зайве право теж помилка
    const EXPECTED: Record<'core_api' | 'onboarding', string[]> = {
      core_api: [
        'SELECT api_keys',
        'SELECT certified_keys',
        'SELECT platforms',
        'UPDATE platforms.max_age_seconds',
        'UPDATE platforms.max_rolls',
        'INSERT prize_tables',
        'SELECT prize_tables',
      ],
      onboarding: [
        'INSERT api_keys',
        'SELECT api_keys',
        'UPDATE api_keys.revoked_at',
        'INSERT certified_keys',
        'SELECT certified_keys',
        'UPDATE certified_keys.revoked_at',
        'INSERT platforms',
        'SELECT platforms',
        'UPDATE platforms.max_age_seconds',
        'UPDATE platforms.max_age_seconds_limit',
        'UPDATE platforms.max_rolls',
        'UPDATE platforms.max_rolls_limit',
        'UPDATE platforms.name',
        'UPDATE platforms.requests_per_second',
      ],
    };

    it.each(['core_api', 'onboarding'] as const)(
      '%s має рівно ті права, що потрібні',
      async (role) => {
        const rows = await owner.query<{ grant: string }[]>(
          `SELECT privilege || ' ' || t.tablename AS "grant"
             FROM pg_tables t,
                  unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
                               'REFERENCES', 'TRIGGER', 'MAINTAIN']) AS privilege
            WHERE t.schemaname = 'public'
              AND has_table_privilege($1, t.tablename::text, privilege)
           UNION ALL
           SELECT 'UPDATE ' || c.table_name || '.' || c.column_name
             FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND has_column_privilege($1, c.table_name::text, c.column_name::text, 'UPDATE')`,
          [role],
        );

        expect(rows.map((row) => row.grant).sort()).toEqual(
          [...EXPECTED[role]].sort(),
        );
      },
    );

    it('core-api не може повернути чинність відкликаному ключу', async () => {
      await onboarding
        .getRepository(CertifiedKeyEntity)
        .update(
          { keyId: 'platform_B_signing_key_v1' },
          { revokedAt: new Date('2026-12-01T00:00:00.000Z') },
        );
      const restore = coreApi
        .getRepository(CertifiedKeyEntity)
        .update({ keyId: 'platform_B_signing_key_v1' }, { revokedAt: null });

      expect((await failureOf(restore)).code).toBe(PERMISSION_DENIED);
    });

    it('core-api змінює політику лише в межах стелі, саму стелю – ні', async () => {
      const set = (changes: Partial<PlatformEntity>) =>
        coreApi
          .getRepository(PlatformEntity)
          .update({ platformId: 'platform_A' }, changes);

      await expect(set({ maxRolls: 10_000 })).resolves.toMatchObject({
        affected: 1,
      });
      expect(await failureOf(set({ maxRolls: 10_001 }))).toMatchObject({
        constraint: 'platforms_max_rolls_range',
      });
      for (const changes of [
        { maxRollsLimit: 200_000 },
        { maxAgeSecondsLimit: 604_801 },
        { requestsPerSecond: 101 },
      ]) {
        expect((await failureOf(set(changes))).code).toBe(PERMISSION_DENIED);
      }
    });

    it.each<[string, () => DataSource, string]>([
      [
        'core-api: змінити конфігурацію',
        () => coreApi,
        `UPDATE prize_tables SET table_signature = table_signature`,
      ],
      [
        'core-api: видалити конфігурацію',
        () => coreApi,
        `DELETE FROM prize_tables`,
      ],
      [
        'onboarding: підмінити публічний ключ',
        () => onboarding,
        `UPDATE certified_keys SET public_key = public_key`,
      ],
      [
        'onboarding: зареєструвати конфігурацію',
        () => onboarding,
        `INSERT INTO prize_tables DEFAULT VALUES`,
      ],
      [
        'core-api: створити таблицю',
        () => coreApi,
        `CREATE TABLE extra (id integer)`,
      ],
    ])('заборонено – %s', async (_, connection, sql) => {
      expect((await failureOf(connection().query(sql))).code).toBe(
        PERMISSION_DENIED,
      );
    });

    it.each<[DbRole, string]>([
      ['draws_app', 'core'],
      ['core_api', 'draws'],
      ['onboarding', 'draws'],
      ['core_owner', 'draws'],
    ])('%s не під’єднається до бази %s', async (role, name) => {
      await expect(database.connect(role, name)).rejects.toMatchObject({
        code: PERMISSION_DENIED,
      });
    });
  });
});

/** Прибирає поле з payload, а хеш рахує заново: інакше спрацювала б перевірка хешу */
function withoutField(row: ReturnType<typeof prizeTable>, field: string) {
  const payload: JsonObject = Object.fromEntries(
    Object.entries(JSON.parse(row.payload) as JsonObject).filter(
      ([key]) => key !== field,
    ),
  );
  return {
    ...row,
    payload: canonicalJson(payload),
    tableHash: canonicalHashHex(payload),
  };
}
