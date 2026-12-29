import {
  type AnyAdapter,
  identifierConfig,
  integerConfig,
  InvalidConfigError,
  type JsonObject,
  stringConfig,
} from '../adapters/adapter';
import { getAdapter } from '../adapters/registry';
import { canonicalHashHex } from '../hashing/hashing';

/** Конфігурація, що пройшла валідацію, разом з адаптером, який її обслуговує */
export interface ParsedModelConfig {
  readonly adapter: AnyAdapter;
  /** Конфігурація у формі, яку читає адаптер (WeightedTableConfig, ThresholdConfig, …) */
  readonly config: unknown;
}

/**
 * Валідація конфігурації за правилами її адаптера (03, крок 2; 08 §2; 07, перевірка 3.5):
 * gameType і adapterVersion обирають адаптер, а він перевіряє решту.
 * Невалідна → InvalidConfigError
 */
export function parseModelConfig(raw: JsonObject): ParsedModelConfig {
  const gameType = stringConfig(raw, 'gameType');
  const adapterVersion = integerConfig(
    raw,
    'adapterVersion',
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const adapter = getAdapter(gameType, adapterVersion);
  return { adapter, config: adapter.parseConfig(raw) };
}

/**
 * Конфігурація для реєстрації (03, кроки 2–3): валідація + похідні поля, які сервіс рахує сам
 * (для WeightedTable – probability і expectedReturn). Заявлені клієнтом похідні поля перезаписуються.
 * Метадані (prizeTableId, platformId, version, registeredAt, activeFrom) додає сервіс реєстрації.
 *
 * У результаті лише поля, які перевірив адаптер. Зайве – помилка: інакше PFaaS підписав би,
 * наприклад, expectedReturn, вигаданий платформою для моделі, де його ніхто не рахує
 */
export function prepareConfig(raw: JsonObject): JsonObject {
  const { adapter, config } = parseModelConfig(raw);
  const prepared: JsonObject = {
    gameId: identifierConfig(raw, 'gameId'),
    gameType: raw['gameType'] as string,
    adapterVersion: raw['adapterVersion'] as number,
    ...(config as JsonObject),
    ...adapter.deriveFields?.(config),
  };
  assertKnownFields(raw, prepared, '');
  return prepared;
}

/** Кожне поле raw, на будь-якій глибині, є і в known. Елементи масиву – теж поля: "items.0.color" */
function assertKnownFields(raw: unknown, known: unknown, path: string): void {
  if (!isObjectOrArray(raw) || !isObjectOrArray(known)) {
    return;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(known, key)) {
      throw new InvalidConfigError(`unknown field ${path}${key}`);
    }
    assertKnownFields(value, known[key], `${path}${key}.`);
  }
}

function isObjectOrArray(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Поля збереженої конфігурації, що НЕ входять у хеш (03, крок 6): результат хешування й підпису
 * та статус, який змінюється з появою нової версії
 */
export const UNHASHED_CONFIG_FIELDS: ReadonlySet<string> = new Set([
  'table_hash',
  'table_signature',
  'keyId',
  'status',
  'supersededAt',
]);

/** Хешовані поля конфігурації (03, крок 4; 07, перевірка 3.1) */
export function hashedConfigFields(table: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(table).filter(([key]) => !UNHASHED_CONFIG_FIELDS.has(key)),
  );
}

/** table_hash: SHA-256 канонічного JSON (RFC 8785) хешованих полів, 64 hex-символи (03, крок 4) */
export function configHashHex(table: JsonObject): string {
  return canonicalHashHex(hashedConfigFields(table));
}
