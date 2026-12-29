import { uniform } from '../rejection-sampling/rejection-sampling';
import {
  type Adapter,
  assertResult,
  BASIS_POINTS,
  integerConfig,
  InvalidConfigError,
  InvalidRollParamsError,
  MAX_CONFIG_ITEMS,
  MAX_RANGE,
  type WinOutcome,
} from './adapter';

/** Конфігурація Sector (08 §8) – лише поля, які читає адаптер */
export interface SectorConfig {
  /** Кількість рівноймовірних секторів: 37 → сектори 0 … 36 */
  readonly sectors: number;
  /** Множник для набору з одного сектора (36 → 36x); маржа – це payoutBase < sectors */
  readonly payoutBase: number;
  /** Дозволені розміри набору */
  readonly allowedSelectionSizes: readonly number[];
}

export interface SectorParams {
  /** Обрані сектори: без повторів, за зростанням */
  readonly selection: readonly number[];
}

/** Sector (08 §8): виграш, якщо result є в selection */
export const sectorAdapter: Adapter<
  SectorConfig,
  SectorParams,
  number,
  WinOutcome
> = {
  parseConfig(raw) {
    const sectors = integerConfig(raw, 'sectors', 2, MAX_RANGE);
    // Маржа закладена в payoutBase (08 §8): очікуване повернення payoutBase / sectors не більше 100%
    const payoutBase = integerConfig(raw, 'payoutBase', 1, sectors);

    // Розміри набору: від 1 до sectors - 1 (набір з усіх секторів виграє завжди), за зростанням
    const sizes = raw['allowedSelectionSizes'];
    if (
      !Array.isArray(sizes) ||
      sizes.length === 0 ||
      sizes.length > MAX_CONFIG_ITEMS
    ) {
      throw new InvalidConfigError(
        `allowedSelectionSizes must be an array of 1 to ${MAX_CONFIG_ITEMS} sizes`,
      );
    }
    const allowedSelectionSizes: number[] = [];
    let previous = 0;
    for (const size of sizes) {
      if (
        typeof size !== 'number' ||
        !Number.isInteger(size) ||
        size <= previous ||
        size >= sectors
      ) {
        throw new InvalidConfigError(
          `allowedSelectionSizes must contain sizes 1 to ${sectors - 1} in ascending order without repeats`,
        );
      }
      allowedSelectionSizes.push(size);
      previous = size;
    }
    return { sectors, payoutBase, allowedSelectionSizes };
  },

  parseRollParams(config, rollParams) {
    const raw = rollParams['selection'];
    if (
      !Array.isArray(raw) ||
      !config.allowedSelectionSizes.includes(raw.length)
    ) {
      throw new InvalidRollParamsError(
        `selection must be an array of ${config.allowedSelectionSizes.join(', ')} sectors`,
      );
    }

    // Кожен номер більший за попередній: це водночас "за зростанням" і "без повторів".
    // Одне канонічне подання набору → однаковий вибір завжди має однаковий підпис (08 §8)
    const selection: number[] = [];
    let previous = -1;
    for (const sector of raw) {
      if (
        typeof sector !== 'number' ||
        !Number.isInteger(sector) ||
        sector <= previous ||
        sector >= config.sectors
      ) {
        throw new InvalidRollParamsError(
          `selection must contain sectors 0 to ${config.sectors - 1} in ascending order without repeats`,
        );
      }
      selection.push(sector);
      previous = sector;
    }
    return { selection };
  },

  draw(stream, config) {
    return uniform(stream, config.sectors).value;
  },

  resolve(result, config, params) {
    assertResult(result, config.sectors);
    const win = params.selection.includes(result);
    const multiplier = Math.floor(
      (config.payoutBase * BASIS_POINTS) / params.selection.length,
    );
    return { win, multiplier: win ? multiplier : 0 };
  },
};
