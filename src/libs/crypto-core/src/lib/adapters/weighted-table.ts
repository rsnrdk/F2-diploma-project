import { uniform } from '../rejection-sampling/rejection-sampling';
import { type Adapter, assertResult } from './adapter';

/** Рядок таблиці призів (03, крок 1) – лише поля, які читає адаптер */
export interface PrizeRange {
  readonly prizeId: string;
  readonly rangeStart: number;
  readonly rangeEnd: number;
}

/** Конфігурація WeightedTable – таблиця призів (03). Валідується окремо (03, крок 2) */
export interface WeightedTableConfig {
  readonly totalRange: number;
  readonly items: readonly PrizeRange[];
}

/** У WeightedTable користувач нічого не обирає (08 §5) */
export type WeightedTableParams = Record<string, never>;

export interface PrizeOutcome {
  readonly prizeId: string;
}

/** WeightedTable (08 §5): приз, у діапазон якого потрапив result */
export const weightedTableAdapter: Adapter<
  WeightedTableConfig,
  WeightedTableParams,
  number,
  PrizeOutcome
> = {
  parseRollParams() {
    // Параметрів немає. Додаткові поля інтегратора (наприклад, drandRound) на outcome
    // не впливають – вони лише підписуються разом з усім rollParams (08 §3)
    return {};
  },

  draw(stream, config) {
    return uniform(stream, config.totalRange).value;
  },

  resolve(result, config) {
    assertResult(result, config.totalRange);
    const item = config.items.find(
      (prize) => prize.rangeStart <= result && result <= prize.rangeEnd,
    );
    if (item === undefined) {
      // Валідна таблиця покриває весь діапазон без дір (03, крок 2.2)
      throw new Error(`no prize covers result ${result}`);
    }
    return { prizeId: item.prizeId };
  },
};
