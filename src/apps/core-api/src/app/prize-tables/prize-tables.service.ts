import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { databaseTime, PrizeTableEntity } from '@pfaas/core-db';
import {
  canonicalJson,
  InvalidConfigError,
  type JsonObject,
  prepareConfig,
  sha256Utf8,
} from '@pfaas/crypto-core';
import { Repository } from 'typeorm';
import {
  ActiveFromTooEarlyError,
  ConfigRejectedError,
  PrizeTableNotFoundError,
  RegistrationConflictError,
} from '../errors';
import { PlatformKeysService } from '../platform-keys/platform-keys.service';

/** 03, крок 7: щонайменше стільки між реєстрацією нової версії та її ввімкненням */
const ACTIVATION_DELAY_MS = 5 * 60_000;

/** Поля, які додає PFaaS, а не платформа (03, кроки 4 і 7) */
type Metadata = Pick<
  PrizeTableEntity,
  'platformId' | 'prizeTableId' | 'version' | 'registeredAt' | 'activeFrom'
>;

/** Конфігурації моделей: реєстрація версій і публічне читання (03, 08 §2) */
@Injectable()
export class PrizeTablesService {
  private readonly logger = new Logger(PrizeTablesService.name);

  constructor(
    @InjectRepository(PrizeTableEntity)
    private readonly tables: Repository<PrizeTableEntity>,
    private readonly keys: PlatformKeysService,
  ) {}

  /**
   * Перша версія моделі або наступна. Без activeFrom вмикається якнайшвидше.
   *
   * Повтор того самого запиту повертає вже зареєстровану версію: якщо відповідь загубилася,
   * платформа може просто надіслати його ще раз
   */
  async register(
    platformId: string,
    rawConfig: JsonObject,
    requestedActiveFrom?: Date,
  ): Promise<JsonObject> {
    const config = validated(rawConfig);
    const gameId = config['gameId'] as string;
    const isRepeatOf = (table: PrizeTableEntity) =>
      table.payload === signedText(config, table) &&
      (requestedActiveFrom === undefined ||
        requestedActiveFrom.getTime() === table.activeFrom.getTime());

    const latest = await this.tables.findOne({
      where: { platformId, gameId },
      order: { version: 'DESC' },
    });
    if (latest !== null && isRepeatOf(latest)) {
      return this.get(platformId, latest.prizeTableId);
    }

    const registeredAt = await databaseTime(this.tables.manager);
    // Першій версії чекати нема чого: операцій у цієї моделі ще не було
    const earliest = new Date(
      registeredAt.getTime() + (latest === null ? 0 : ACTIVATION_DELAY_MS),
    );
    const activeFrom = requestedActiveFrom ?? earliest;
    if (activeFrom < earliest) {
      throw new ActiveFromTooEarlyError(earliest);
    }

    const version = (latest?.version ?? 0) + 1;
    const prizeTableId = `${gameId}_v${version}`;
    const metadata = {
      platformId,
      prizeTableId,
      version,
      registeredAt,
      activeFrom,
    };
    const payload = signedText(config, metadata);
    const hash = sha256Utf8(payload);
    const { keyId, signature } = await this.keys.sign(
      platformId,
      hash,
      registeredAt,
    );

    // orIgnore: паралельний запит міг устигнути зареєструвати цю версію раніше.
    // Чинний той рядок, що вже в базі, – його й порівнюємо зі своїм
    await this.tables
      .createQueryBuilder()
      .insert()
      .values({
        ...metadata,
        gameId,
        payload,
        tableHash: Buffer.from(hash).toString('hex'),
        tableSignature: signature,
        keyId,
      })
      .orIgnore()
      .execute();
    const saved = await this.tables.findOneByOrFail({
      platformId,
      prizeTableId,
    });
    if (!isRepeatOf(saved)) {
      throw new RegistrationConflictError(gameId);
    }

    this.logger.log(
      `${platformId} registered ${prizeTableId}, active from ${saved.activeFrom.toISOString()}`,
    );
    return this.get(platformId, prizeTableId);
  }

  /** Конфігурація в тому вигляді, який читає верифікатор (03, крок 6; 07 §1) */
  async get(platformId: string, prizeTableId: string): Promise<JsonObject> {
    // Час – теж із бази: щойно зареєстрована версія не має здаватися запланованою лише тому,
    // що годинник цього сервера відстає
    const [row] = await this.tables.query<StoredTable[]>(
      `SELECT payload,
              table_hash AS "tableHash",
              table_signature AS "tableSignature",
              key_id AS "keyId",
              active_from AS "activeFrom",
              (SELECT min(newer.active_from)
                 FROM prize_tables AS newer
                WHERE newer.platform_id = prize_tables.platform_id
                  AND newer.game_id = prize_tables.game_id
                  AND newer.version > prize_tables.version) AS "supersededAt",
              now() AS now
         FROM prize_tables
        WHERE platform_id = $1 AND prize_table_id = $2`,
      [platformId, prizeTableId],
    );
    if (row === undefined) {
      throw new PrizeTableNotFoundError(platformId, prizeTableId);
    }
    return {
      ...(JSON.parse(row.payload) as JsonObject),
      table_hash: row.tableHash,
      table_signature: row.tableSignature,
      keyId: row.keyId,
      status: statusOf(row),
      supersededAt: row.supersededAt?.toISOString() ?? null,
    };
  }
}

type StoredTable = Pick<
  PrizeTableEntity,
  'payload' | 'tableHash' | 'tableSignature' | 'keyId' | 'activeFrom'
> & { readonly supersededAt: Date | null; readonly now: Date };

/** Правила адаптера – у crypto-core, їх же застосує верифікатор (07, перевірка 3.5) */
function validated(rawConfig: JsonObject): JsonObject {
  try {
    return prepareConfig(rawConfig);
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      throw new ConfigRejectedError(error.message);
    }
    throw error;
  }
}

/** Канонічний текст, який хешується й підписується (03, крок 4) */
function signedText(config: JsonObject, metadata: Metadata): string {
  return canonicalJson({
    ...config,
    platformId: metadata.platformId,
    prizeTableId: metadata.prizeTableId,
    version: metadata.version,
    registeredAt: metadata.registeredAt.toISOString(),
    activeFrom: metadata.activeFrom.toISOString(),
  });
}

function statusOf({ activeFrom, supersededAt, now }: StoredTable): string {
  // Заплановану версію могли замінити ще до ввімкнення: тоді вона не діятиме ніколи
  if (
    supersededAt !== null &&
    (supersededAt <= now || supersededAt <= activeFrom)
  ) {
    return 'superseded';
  }
  return activeFrom <= now ? 'active' : 'scheduled';
}
