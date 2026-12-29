import { type JsonValue } from '../canonical-json/canonical-json';
import { type NumberStream } from '../number-stream/number-stream';

/** JSON-об'єкт: конфігурація моделі або rollParams */
export type JsonObject = Readonly<Record<string, JsonValue>>;

/** rollParams із запиту roll(): форму перевіряє API (05, крок 2), значення – адаптер */
export type RollParams = JsonObject;

/** rollParams не відповідають правилам адаптера → 400 INVALID_ROLL_PARAMS (05, крок 10) */
export class InvalidRollParamsError extends Error {
  override readonly name = 'InvalidRollParamsError';
}

/** Конфігурація не проходить валідацію адаптера (03, крок 2; 08 §2) – реєстрація відхиляється */
export class InvalidConfigError extends Error {
  override readonly name = 'InvalidConfigError';
}

/** Результат моделей "виграш / програш"; multiplier – у базисних пунктах, 19800 = 1.98x (08 §4) */
export interface WinOutcome {
  readonly win: boolean;
  readonly multiplier: number;
}

/** Скільки базисних пунктів в одиниці: 10000 б.п. = 1x = 100% (08 §4) */
export const BASIS_POINTS = 10_000;

/** Найбільший RANGE: число береться з 4 байтів (03, крок 2.4) */
export const MAX_RANGE = 2 ** 32;

/** Найбільше елементів у списку конфігурації: призів (08 §10) чи дозволених розмірів набору */
export const MAX_CONFIG_ITEMS = 1000;

/**
 * Адаптер моделі (08 §1) – чисті функції: без випадковості, часу, БД і мережі.
 * range(config) з 08 §1 живе всередині draw: для форм 1–2 це одне число uniform(range),
 * для форми 3 (Shuffle) – кілька чисел, кожне зі своїм діапазоном.
 */
export interface Adapter<Config, Params, Result, Outcome> {
  /** Перевіряє конфігурацію правилами адаптера (08 §2); невалідна → InvalidConfigError */
  parseConfig(raw: JsonObject): Config;
  /** Похідні поля, які сервіс рахує сам і додає до конфігурації перед хешуванням (03, крок 3) */
  deriveFields?(config: Config): JsonObject;
  /** Перевіряє rollParams правилами адаптера; невалідні → InvalidRollParamsError */
  parseRollParams(config: Config, rollParams: RollParams): Params;
  /** Бере result із потоку чисел (05, крок 6; 07, перевірка 8) */
  draw(stream: NumberStream, config: Config, params: Params): Result;
  /** result → outcome (05, крок 7; 07, перевірка 4.1) */
  resolve(result: Result, config: Config, params: Params): Outcome;
}

/** Будь-який адаптер – для реєстру, де поруч лежать адаптери з різними типами */
export type AnyAdapter = Adapter<unknown, unknown, unknown, unknown>;

type ErrorClass = new (message: string) => Error;

/** Ціле число source[key] у межах min … max, інакше помилка заданого класу */
export function integerField(
  source: JsonObject,
  key: string,
  min: number,
  max: number,
  error: ErrorClass,
): number {
  const value = source[key];
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new error(`${key} must be an integer from ${min} to ${max}`);
  }
  return value;
}

/** Ціле число rollParams[key] у межах min … max, інакше InvalidRollParamsError */
export function integerParam(
  rollParams: RollParams,
  key: string,
  min: number,
  max: number,
): number {
  return integerField(rollParams, key, min, max, InvalidRollParamsError);
}

/** Ціле число config[key] у межах min … max, інакше InvalidConfigError */
export function integerConfig(
  config: JsonObject,
  key: string,
  min: number,
  max: number,
): number {
  return integerField(config, key, min, max, InvalidConfigError);
}

/** Непорожній рядок config[key], інакше InvalidConfigError */
export function stringConfig(config: JsonObject, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new InvalidConfigError(`${key} must be a non-empty string`);
  }
  return value;
}

/**
 * Ідентифікатор config[key]: gameId, prizeId. Лише латиниця, цифри, "_" і "-" (03, крок 2.5):
 * кирилична "а" виглядає як латинська, і в таблиці могли б бути два "однакові" призи
 */
export function identifierConfig(config: JsonObject, key: string): string {
  const value = stringConfig(config, key);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new InvalidConfigError(
      `${key} must be 1 to 64 characters: letters A-Z, digits, "_" and "-"`,
    );
  }
  return value;
}

/** Назва для людей config[key]: без керівних символів і половинок сурогатних пар (03, крок 2.5) */
export function titleConfig(config: JsonObject, key: string): string {
  const value = stringConfig(config, key);
  if (!/^[^\p{Cc}\p{Cs}]{1,200}$/u.test(value)) {
    throw new InvalidConfigError(
      `${key} must be 1 to 200 characters without control characters`,
    );
  }
  return value;
}

/** Скінченне число config[key] не менше за min (гроші: value, costOfEntry), інакше InvalidConfigError */
export function numberConfig(
  config: JsonObject,
  key: string,
  min: number,
): number {
  const value = config[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new InvalidConfigError(`${key} must be a finite number >= ${min}`);
  }
  return value;
}

/** Масив об'єктів config[key] довжиною min … max, інакше InvalidConfigError */
export function objectArrayConfig(
  config: JsonObject,
  key: string,
  min: number,
  max: number,
): JsonObject[] {
  const value = config[key];
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new InvalidConfigError(
      `${key} must be an array of ${min} to ${max} objects`,
    );
  }
  return value.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new InvalidConfigError(`${key}[${index}] must be an object`);
    }
    return item;
  });
}

/**
 * Перевіряє, що result – ціле число 0 … range - 1.
 * Під час /verify result приходить із payload, тож йому не можна довіряти наосліп
 */
export function assertResult(result: number, range: number): void {
  if (!Number.isInteger(result) || result < 0 || result >= range) {
    throw new RangeError(`result must be an integer from 0 to ${range - 1}`);
  }
}
