import { uniform } from '../rejection-sampling/rejection-sampling';
import {
  type Adapter,
  identifierConfig,
  integerParam,
  InvalidConfigError,
  MAX_CONFIG_ITEMS,
  MAX_RANGE,
  objectArrayConfig,
  titleConfig,
} from './adapter';

/** Приз пулу: ранг r отримує picks[r - 1] (08 §10, 12) */
export interface RankedPrize {
  readonly rank: number;
  readonly prizeId: string;
  readonly name: string;
}

/** Конфігурація Shuffle (08 §10) */
export interface ShuffleConfig {
  /** Призи за рангами 1 … K, по порядку */
  readonly prizes: readonly RankedPrize[];
}

export interface ShuffleParams {
  /** N – розмір пулу, K <= N <= 2^32 */
  readonly poolSize: number;
}

export interface ShuffleOutcome {
  /** K різних індексів пулу; приз рангу r отримує picks[r - 1] */
  readonly picks: readonly number[];
}

/**
 * Shuffle (08 §10): K різних елементів із пулу N, частковий Фішер-Єйтс.
 * result – масив [u_0, …, u_(K-1)], u_i з діапазону 0 … N - i - 1
 */
export const shuffleAdapter: Adapter<
  ShuffleConfig,
  ShuffleParams,
  readonly number[],
  ShuffleOutcome
> = {
  parseConfig(raw) {
    // K = prizes.length, від 1 до 1000 (08 §10)
    const prizes = objectArrayConfig(raw, 'prizes', 1, MAX_CONFIG_ITEMS).map(
      (prize, index): RankedPrize => {
        // Ранги 1 … K рівно по порядку: тоді приз рангу r однозначно отримує picks[r - 1]
        if (prize['rank'] !== index + 1) {
          throw new InvalidConfigError(
            `prizes[${index}].rank must be ${index + 1}`,
          );
        }
        return {
          rank: index + 1,
          prizeId: identifierConfig(prize, 'prizeId'),
          name: titleConfig(prize, 'name'),
        };
      },
    );
    return { prizes };
  },

  parseRollParams(config, rollParams) {
    return {
      poolSize: integerParam(
        rollParams,
        'poolSize',
        config.prizes.length,
        MAX_RANGE,
      ),
    };
  },

  draw(stream, config, params) {
    // Діапазон зменшується на 1 на кожному кроці: N, N - 1, …, N - K + 1.
    // Усі числа беруться з одного потоку підряд (08 §10, 09 §6)
    return config.prizes.map(
      (_prize, i) => uniform(stream, params.poolSize - i).value,
    );
  },

  resolve(result, config, params) {
    const k = config.prizes.length;
    if (result.length !== k) {
      throw new RangeError(`result must contain ${k} numbers`);
    }

    // Віртуальний пул [0, 1, …, N - 1]: зберігаємо лише змінені позиції,
    // тож навіть N = 2^32 не потребує масиву на 4 мільярди елементів (08 §10)
    const swapped = new Map<number, number>();
    const valueAt = (position: number) => swapped.get(position) ?? position;

    const picks: number[] = [];
    result.forEach((u, i) => {
      const range = params.poolSize - i;
      if (!Number.isInteger(u) || u < 0 || u >= range) {
        throw new RangeError(
          `result[${i}] must be an integer from 0 to ${range - 1}`,
        );
      }
      // Обмін pool[i] і pool[j]: обраний елемент іде в picks, а на його місце стає pool[i].
      // Позицію i більше ніхто не читає (наступні j >= i + 1), тож її можна не записувати
      const j = i + u;
      picks.push(valueAt(j));
      swapped.set(j, valueAt(i));
    });
    return { picks };
  },
};
