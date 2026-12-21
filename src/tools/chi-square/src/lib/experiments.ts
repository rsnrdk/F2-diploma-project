import {
  binaryAdapter,
  type NumberStream,
  sectorAdapter,
  shuffleAdapter,
  thresholdAdapter,
  uniform,
  weightedTableAdapter,
} from '@pfaas/crypto-core';
import {
  BINARY_CONFIG,
  PRIZE_TABLE,
  SECTOR_CONFIG,
  SHUFFLE_CONFIG,
  THRESHOLD_CONFIG,
} from '@pfaas/test-vectors';

/** Категорії результату: імовірність кожної за документацією і номер категорії для значення */
export interface Categories {
  readonly probabilities: readonly number[];
  categoryOf(value: number): number;
}

export interface Experiment {
  /** Коротка назва: для --only і звіту */
  readonly id: string;
  /** Що перевіряється і де це описано */
  readonly title: string;
  /** true – контроль: у генераторі є зміщення, і тест зобов'язаний його знайти (09 §9) */
  readonly shouldDetect: boolean;
  readonly probabilities: readonly number[];
  /** Категорія результату однієї операції */
  categoryOf(stream: NumberStream): number;
}

/** Більше категорій не робимо: при 10^6 операцій на кожну припадає щонайменше 100 випадань */
export const MAX_CATEGORIES = 10_000;
/** Великий діапазон ділиться на стільки інтервалів (09 §9) */
export const BINS = 100;

/** Відкидається майже половина чанків: maxValid = RANGE, а 2^32 ≈ 2 × RANGE (09 §5) */
export const MAX_REJECTION_RANGE = 2 ** 31 + 1;

/**
 * Найгірший RANGE для наївного %: 2^32 = RANGE + RANGE / 2, тож нижня половина
 * значень має по два вхідні числа, верхня – по одному: 2/3 випадань проти 1/3
 */
export const NAIVE_WORST_RANGE = Math.ceil(2 ** 33 / 3);

/** Кожне значення 0 … range − 1 рівноймовірне; великий range – BINS рівних інтервалів */
export function uniformCategories(range: number): Categories {
  if (range <= MAX_CATEGORIES) {
    return {
      probabilities: Array.from({ length: range }, () => 1 / range),
      categoryOf: (value) => value,
    };
  }
  // Інтервал bin – значення від start(bin) до start(bin + 1) − 1. Якщо range не ділиться
  // на BINS, інтервали різняться на одне значення – імовірності рахуються точно
  const start = (bin: number) => Math.ceil((bin * range) / BINS);
  return {
    probabilities: Array.from(
      { length: BINS },
      (_, bin) => (start(bin + 1) - start(bin)) / range,
    ),
    // value · BINS < 2^39 – ціле без втрат точності
    categoryOf: (value) => Math.floor((value * BINS) / range),
  };
}

/** Програш (0) і виграш (1) */
function winCategories(winProbability: number): Categories {
  return {
    probabilities: [1 - winProbability, winProbability],
    categoryOf: (win) => win,
  };
}

/** Усі впорядковані вибори k різних чисел з 0 … n − 1: їх n!/(n − k)! */
export function arrangements(n: number, k: number): number[][] {
  let result: number[][] = [[]];
  for (let i = 0; i < k; i++) {
    result = result.flatMap((prefix) =>
      Array.from({ length: n }, (_, x) => x)
        .filter((x) => !prefix.includes(x))
        .map((x) => [...prefix, x]),
    );
  }
  return result;
}

function experiment(
  id: string,
  title: string,
  categories: Categories,
  valueOf: (stream: NumberStream) => number,
  shouldDetect = false,
): Experiment {
  return {
    id,
    title,
    shouldDetect,
    probabilities: categories.probabilities,
    categoryOf: (stream) => categories.categoryOf(valueOf(stream)),
  };
}

/** Перше число потоку за модулем, без відкидання – саме те, від чого захищає 09 */
function naiveModulo(stream: NumberStream, range: number): number {
  return stream.next().value % range;
}

/** Експерименти: саме число (09 §9), кожен адаптер на прикладі з документації, контроль */
export function createExperiments(): Experiment[] {
  const binary = binaryAdapter.parseConfig(BINARY_CONFIG);
  const binaryParams = binaryAdapter.parseRollParams(binary, { choice: 0 });

  const threshold = thresholdAdapter.parseConfig(THRESHOLD_CONFIG);
  const target = 5000;
  const thresholdParams = thresholdAdapter.parseRollParams(threshold, {
    direction: 'over',
    target,
  });

  const sector = sectorAdapter.parseConfig(SECTOR_CONFIG);
  const selection = Array.from({ length: 18 }, (_, i) => i);
  const sectorParams = sectorAdapter.parseRollParams(sector, { selection });

  const table = weightedTableAdapter.parseConfig(PRIZE_TABLE);

  const shuffle = shuffleAdapter.parseConfig(SHUFFLE_CONFIG);
  const k = shuffle.prizes.length;
  const smallPool = shuffleAdapter.parseRollParams(shuffle, { poolSize: 10 });
  const largePool = shuffleAdapter.parseRollParams(shuffle, {
    poolSize: 100_000,
  });
  const arrangementIndex = new Map(
    arrangements(smallPool.poolSize, k).map((picks, i) => [picks.join(), i]),
  );
  const picksOf = (stream: NumberStream, params: typeof smallPool) =>
    shuffleAdapter.resolve(
      shuffleAdapter.draw(stream, shuffle, params),
      shuffle,
      params,
    ).picks;

  return [
    experiment(
      'uniform-10000',
      'uniform, RANGE = 10 000 (09 §9)',
      uniformCategories(10_000),
      (stream) => uniform(stream, 10_000).value,
    ),
    experiment(
      'uniform-max-rejection',
      'uniform, RANGE = 2^31 + 1: відкидається майже половина чанків (09 §5)',
      uniformCategories(MAX_REJECTION_RANGE),
      (stream) => uniform(stream, MAX_REJECTION_RANGE).value,
    ),
    experiment(
      'uniform-naive-worst',
      'uniform, RANGE = ⌈2^33 / 3⌉: той, де наївний % зміщений найпомітніше',
      uniformCategories(NAIVE_WORST_RANGE),
      (stream) => uniform(stream, NAIVE_WORST_RANGE).value,
    ),
    experiment(
      'binary',
      'Binary (08 §7): result 0 або 1',
      uniformCategories(2),
      (stream) => binaryAdapter.draw(stream, binary, binaryParams),
    ),
    experiment(
      'threshold',
      'Threshold (08 §6): result 0 … 9999',
      uniformCategories(threshold.range),
      (stream) => thresholdAdapter.draw(stream, threshold, thresholdParams),
    ),
    experiment(
      'threshold-win',
      `Threshold (08 §6): over ${target} виграє з імовірністю 4999 / 10 000`,
      // over – виграють target + 1 … range − 1
      winCategories((threshold.range - 1 - target) / threshold.range),
      (stream) => {
        const result = thresholdAdapter.draw(
          stream,
          threshold,
          thresholdParams,
        );
        return Number(
          thresholdAdapter.resolve(result, threshold, thresholdParams).win,
        );
      },
    ),
    experiment(
      'sector',
      'Sector (08 §8): сектори 0 … 36',
      uniformCategories(sector.sectors),
      (stream) => sectorAdapter.draw(stream, sector, sectorParams),
    ),
    experiment(
      'sector-win',
      'Sector (08 §8): набір із 18 секторів виграє з імовірністю 18 / 37',
      winCategories(selection.length / sector.sectors),
      (stream) => {
        const result = sectorAdapter.draw(stream, sector, sectorParams);
        return Number(sectorAdapter.resolve(result, sector, sectorParams).win);
      },
    ),
    experiment(
      'weighted-table',
      'WeightedTable (08 §5): result 0 … 9999',
      uniformCategories(table.totalRange),
      (stream) => weightedTableAdapter.draw(stream, table, {}),
    ),
    experiment(
      'weighted-table-prize',
      'WeightedTable (03, 08 §5): призи з імовірностями 0.6 / 0.35 / 0.05',
      {
        // Імовірність призу – частка його діапазону (03, крок 3)
        probabilities: table.items.map(
          (item) => (item.rangeEnd - item.rangeStart + 1) / table.totalRange,
        ),
        categoryOf: (index) => index,
      },
      (stream) => {
        const result = weightedTableAdapter.draw(stream, table, {});
        const { prizeId } = weightedTableAdapter.resolve(result, table, {});
        return table.items.findIndex((item) => item.prizeId === prizeId);
      },
    ),
    experiment(
      'shuffle-10',
      `Shuffle (08 §10): N = 10, K = 3 – усі ${arrangementIndex.size} упорядковані трійки рівноймовірні`,
      {
        probabilities: Array.from(
          { length: arrangementIndex.size },
          () => 1 / arrangementIndex.size,
        ),
        categoryOf: (index) => index,
      },
      // Повтор у picks не знайдеться в переліку → -1 → помилка, а не статистика
      (stream) => arrangementIndex.get(picksOf(stream, smallPool).join()) ?? -1,
    ),
    experiment(
      'shuffle-100000',
      'Shuffle (12): N = 100 000, K = 3 – приз рангу 3 рівноймовірно в будь-кого',
      uniformCategories(largePool.poolSize),
      // Останній ранг: на нього впливають усі попередні обміни
      (stream) => picksOf(stream, largePool).at(-1) ?? -1,
    ),
    experiment(
      'control-naive-worst',
      'контроль: наївний % на RANGE = ⌈2^33 / 3⌉ – тест має знайти зміщення 2/3 проти 1/2',
      uniformCategories(NAIVE_WORST_RANGE),
      (stream) => naiveModulo(stream, NAIVE_WORST_RANGE),
      true,
    ),
    experiment(
      'control-naive-09',
      'контроль з 09 §9: наївний % на RANGE = 2^31 + 1 – зміщені лише 2 значення з 2^31, тест їх не бачить',
      uniformCategories(MAX_REJECTION_RANGE),
      (stream) => naiveModulo(stream, MAX_REJECTION_RANGE),
    ),
  ];
}
