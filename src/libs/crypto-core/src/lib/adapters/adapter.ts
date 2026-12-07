import { type JsonValue } from '../canonical-json/canonical-json';
import { type NumberStream } from '../number-stream/number-stream';

/** rollParams із запиту roll(): форму перевіряє API (05, крок 2), значення – адаптер */
export type RollParams = Readonly<Record<string, JsonValue>>;

/** rollParams не відповідають правилам адаптера → 400 INVALID_ROLL_PARAMS (05, крок 10) */
export class InvalidRollParamsError extends Error {
  override readonly name = 'InvalidRollParamsError';
}

/** Результат моделей "виграш / програш"; multiplier – у базисних пунктах, 19800 = 1.98x (08 §4) */
export interface WinOutcome {
  readonly win: boolean;
  readonly multiplier: number;
}

/**
 * Адаптер моделі (08 §1) – чисті функції: без випадковості, часу, БД і мережі.
 * range(config) з 08 §1 живе всередині draw: для форм 1–2 це одне число uniform(range),
 * для форми 3 (Shuffle) – кілька чисел, кожне зі своїм діапазоном.
 */
export interface Adapter<Config, Params, Result, Outcome> {
  /** Перевіряє rollParams правилами адаптера; невалідні → InvalidRollParamsError */
  parseRollParams(config: Config, rollParams: RollParams): Params;
  /** Бере result із потоку чисел (05, крок 6; 07, перевірка 8) */
  draw(stream: NumberStream, config: Config, params: Params): Result;
  /** result → outcome (05, крок 7; 07, перевірка 4.1) */
  resolve(result: Result, config: Config, params: Params): Outcome;
}

/** Ціле число rollParams[key] у межах min … max, інакше InvalidRollParamsError */
export function integerParam(
  rollParams: RollParams,
  key: string,
  min: number,
  max: number,
): number {
  const value = rollParams[key];
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new InvalidRollParamsError(
      `${key} must be an integer from ${min} to ${max}`,
    );
  }
  return value;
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
