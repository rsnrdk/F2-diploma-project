import { uniform } from '../rejection-sampling/rejection-sampling';
import {
  type Adapter,
  assertResult,
  BASIS_POINTS,
  integerConfig,
  integerParam,
  InvalidRollParamsError,
  MAX_RANGE,
  type WinOutcome,
} from './adapter';

/** Конфігурація Threshold (08 §6) – лише поля, які читає адаптер */
export interface ThresholdConfig {
  /** Діапазон result: 10000 → 0 … 9999, на екрані 0.00 … 99.99 */
  readonly range: number;
  /** Маржа платформи в базисних пунктах: 100 = 1% */
  readonly margin: number;
  /** Межі кількості виграшних значень – захист від надто великих множників */
  readonly minWinCount: number;
  readonly maxWinCount: number;
}

export interface ThresholdParams {
  readonly direction: 'under' | 'over';
  readonly target: number;
}

/** Скільки значень result виграють: under – 0 … target - 1, over – target + 1 … range - 1 */
function winCount(params: ThresholdParams, range: number): number {
  return params.direction === 'under'
    ? params.target
    : range - 1 - params.target;
}

/** Threshold (08 §6): виграш, якщо result < target (under) або result > target (over) */
export const thresholdAdapter: Adapter<
  ThresholdConfig,
  ThresholdParams,
  number,
  WinOutcome
> = {
  parseConfig(raw) {
    const range = integerConfig(raw, 'range', 2, MAX_RANGE);
    // margin = 0 – чесні множники без маржі; 10000 обнулив би будь-який виграш
    const margin = integerConfig(raw, 'margin', 0, BASIS_POINTS - 1);
    // winCount не може бути 0 (ділення на нуль) і не може перевищувати range - 1:
    // це найбільше, що дає under (range - 1) чи over 0
    const maxWinCount = integerConfig(raw, 'maxWinCount', 1, range - 1);
    const minWinCount = integerConfig(raw, 'minWinCount', 1, maxWinCount);
    return { range, margin, minWinCount, maxWinCount };
  },

  parseRollParams(config, rollParams) {
    const direction = rollParams['direction'];
    if (direction !== 'under' && direction !== 'over') {
      throw new InvalidRollParamsError('direction must be "under" or "over"');
    }
    const target = integerParam(rollParams, 'target', 0, config.range - 1);

    // Межі шансу перевіряються ДО операції: winCount = 1 дав би множник 9900x (08 §6)
    const params: ThresholdParams = { direction, target };
    const count = winCount(params, config.range);
    if (count < config.minWinCount || count > config.maxWinCount) {
      throw new InvalidRollParamsError(
        `win count must be from ${config.minWinCount} to ${config.maxWinCount}`,
      );
    }
    return params;
  },

  draw(stream, config) {
    return uniform(stream, config.range).value;
  },

  resolve(result, config, params) {
    assertResult(result, config.range);
    const win =
      params.direction === 'under'
        ? result < params.target
        : result > params.target;

    // Чесний множник = range / winCount; маржа множить його на (1 - margin).
    // Усе в цілих числах < 2^53, ділення округлюється вниз (08 §4)
    const multiplier = Math.floor(
      ((BASIS_POINTS - config.margin) * config.range) /
        winCount(params, config.range),
    );
    return { win, multiplier: win ? multiplier : 0 };
  },
};
