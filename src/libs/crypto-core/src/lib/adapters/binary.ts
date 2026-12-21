import { uniform } from '../rejection-sampling/rejection-sampling';
import {
  type Adapter,
  assertResult,
  BASIS_POINTS,
  integerConfig,
  integerParam,
  type WinOutcome,
} from './adapter';

// Два рівноймовірні варіанти: 0 і 1 (08 §7)
const BINARY_RANGE = 2;

/** Конфігурація Binary (08 §7) – лише поля, які читає адаптер */
export interface BinaryConfig {
  /** Множник виграшу в базисних пунктах: 19800 = 1.98x */
  readonly multiplier: number;
}

export interface BinaryParams {
  /** Варіант, обраний користувачем: 0 або 1 */
  readonly choice: number;
}

/** Binary (08 §7): виграш, якщо result == choice */
export const binaryAdapter: Adapter<
  BinaryConfig,
  BinaryParams,
  number,
  WinOutcome
> = {
  parseConfig(raw) {
    // Очікуване повернення не більше 100%: множник не більший за чесні 2x (19800 = 2 × (1 - 1%))
    return {
      multiplier: integerConfig(
        raw,
        'multiplier',
        1,
        BINARY_RANGE * BASIS_POINTS,
      ),
    };
  },

  parseRollParams(_config, rollParams) {
    return { choice: integerParam(rollParams, 'choice', 0, BINARY_RANGE - 1) };
  },

  draw(stream) {
    return uniform(stream, BINARY_RANGE).value;
  },

  resolve(result, config, params) {
    assertResult(result, BINARY_RANGE);
    const win = result === params.choice;
    return { win, multiplier: win ? config.multiplier : 0 };
  },
};
