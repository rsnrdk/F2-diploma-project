import { uniform } from '../rejection-sampling/rejection-sampling';
import {
  type Adapter,
  assertResult,
  identifierConfig,
  integerConfig,
  InvalidConfigError,
  type JsonObject,
  MAX_CONFIG_ITEMS,
  MAX_RANGE,
  numberConfig,
  objectArrayConfig,
  titleConfig,
} from './adapter';

/** Рядок таблиці призів (03, крок 1) */
export interface PrizeItem {
  readonly prizeId: string;
  readonly name: string;
  readonly rangeStart: number;
  readonly rangeEnd: number;
  /** Вартість призу – лише для expectedReturn (03, крок 3) */
  readonly value: number;
}

/** Конфігурація WeightedTable – таблиця призів (03, крок 1) */
export interface WeightedTableConfig {
  readonly totalRange: number;
  /** Вартість участі – лише для expectedReturn (03, крок 3) */
  readonly costOfEntry: number;
  readonly items: readonly PrizeItem[];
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
> & {
  deriveFields(config: WeightedTableConfig): JsonObject;
} = {
  parseConfig(raw) {
    // 2.4: число береться з 4 байтів HMAC
    const totalRange = integerConfig(raw, 'totalRange', 2, MAX_RANGE);
    const costOfEntry = numberConfig(raw, 'costOfEntry', 0);
    if (costOfEntry === 0) {
      // на costOfEntry ділиться expectedReturn (03, крок 3)
      throw new InvalidConfigError('costOfEntry must be greater than 0');
    }

    const items = objectArrayConfig(raw, 'items', 1, MAX_CONFIG_ITEMS).map(
      (item): PrizeItem => {
        const rangeStart = integerConfig(item, 'rangeStart', 0, totalRange - 1);
        const rangeEnd = integerConfig(item, 'rangeEnd', 0, totalRange - 1);
        // 2.4: 0 <= rangeStart <= rangeEnd <= totalRange - 1
        if (rangeStart > rangeEnd) {
          throw new InvalidConfigError(
            `rangeStart ${rangeStart} is greater than rangeEnd ${rangeEnd}`,
          );
        }
        return {
          prizeId: identifierConfig(item, 'prizeId'),
          name: titleConfig(item, 'name'),
          rangeStart,
          rangeEnd,
          value: numberConfig(item, 'value', 0),
        };
      },
    );

    // 2.3: унікальність prizeId
    const prizeIds = new Set(items.map((item) => item.prizeId));
    if (prizeIds.size !== items.length) {
      throw new InvalidConfigError('prizeId must be unique within a table');
    }

    // 2.1–2.2: після сортування кожен діапазон починається рівно там, де закінчився попередній.
    // Раніше – перетин, пізніше – дірка; останній має закінчуватися на totalRange - 1
    const sorted = [...items].sort((a, b) => a.rangeStart - b.rangeStart);
    let next = 0;
    for (const item of sorted) {
      if (item.rangeStart < next) {
        throw new InvalidConfigError(
          `range of ${item.prizeId} overlaps the previous range`,
        );
      }
      if (item.rangeStart > next) {
        throw new InvalidConfigError(
          `values ${next} to ${item.rangeStart - 1} are not covered by any prize`,
        );
      }
      next = item.rangeEnd + 1;
    }
    if (next !== totalRange) {
      throw new InvalidConfigError(
        `values ${next} to ${totalRange - 1} are not covered by any prize`,
      );
    }

    return { totalRange, costOfEntry, items };
  },

  /**
   * Похідні поля (03, крок 3): рахуються лише з діапазонів, заявлені клієнтом значення ігноруються.
   * Порядок операцій зафіксовано: від нього залежать останні біти дробових чисел, а отже й хеш
   */
  deriveFields(config) {
    const items = config.items.map((item) => ({
      prizeId: item.prizeId,
      name: item.name,
      rangeStart: item.rangeStart,
      rangeEnd: item.rangeEnd,
      probability: (item.rangeEnd - item.rangeStart + 1) / config.totalRange,
      value: item.value,
    }));
    const expectedReturn =
      items.reduce((sum, item) => sum + item.probability * item.value, 0) /
      config.costOfEntry;
    if (!Number.isFinite(expectedReturn)) {
      // Наприклад, value 1e308 і costOfEntry 0.0001: у JSON нескінченності немає
      throw new InvalidConfigError('expectedReturn is too large');
    }
    return { items, expectedReturn };
  },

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
