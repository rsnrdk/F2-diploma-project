import { NumberStream } from '@pfaas/crypto-core';
import {
  arrangements,
  BINS,
  createExperiments,
  type Experiment,
  MAX_CATEGORIES,
  MAX_REJECTION_RANGE,
  NAIVE_WORST_RANGE,
  uniformCategories,
} from './experiments';
import {
  OPERATIONS_PER_SEED,
  operationStreams,
  serverSeedOf,
} from './operations';
import { runAll, runExperiment } from './run';

describe('operationStreams', () => {
  /** Перше число кожної операції – щоб порівнювати потоки */
  const firstValues = (seed: string, count: number) =>
    Array.from(operationStreams(seed, count), (stream) => stream.next().value);

  it('рівно count операцій; nonce підряд, після OPERATIONS_PER_SEED – новий server_seed', () => {
    const count = OPERATIONS_PER_SEED + 3;
    const values = firstValues('seed', count);
    expect(values).toHaveLength(count);

    const expectedAt = (index: number, nonce: number) =>
      new NumberStream(
        serverSeedOf('seed', index),
        `chi_square_${index}`,
        nonce,
      ).next().value;
    expect(values[0]).toBe(expectedAt(0, 0));
    expect(values[OPERATIONS_PER_SEED - 1]).toBe(
      expectedAt(0, OPERATIONS_PER_SEED - 1),
    );
    expect(values[OPERATIONS_PER_SEED]).toBe(expectedAt(1, 0));
    expect(values[count - 1]).toBe(expectedAt(1, 2));
  });

  it('той самий seed → ті самі операції; інший seed → інші', () => {
    expect(firstValues('a', 50)).toEqual(firstValues('a', 50));
    expect(firstValues('a', 50)).not.toEqual(firstValues('b', 50));
  });

  it('server_seed – 32 байти в hex, як згенерований сервісом (04, крок 1)', () => {
    expect(serverSeedOf('seed', 0)).toMatch(/^[0-9a-f]{64}$/);
    expect(serverSeedOf('seed', 0)).not.toBe(serverSeedOf('seed', 1));
  });
});

describe('uniformCategories', () => {
  it('малий range: кожне значення – окрема категорія', () => {
    const categories = uniformCategories(37);
    expect(categories.probabilities).toHaveLength(37);
    expect(categories.categoryOf(36)).toBe(36);
    expect(uniformCategories(MAX_CATEGORIES).probabilities).toHaveLength(
      MAX_CATEGORIES,
    );
  });

  it.each([
    MAX_CATEGORIES + 1,
    100_000,
    MAX_REJECTION_RANGE,
    NAIVE_WORST_RANGE,
    2 ** 32,
  ])(
    'range %d: BINS інтервалів, що різняться не більше ніж на одне значення',
    (range) => {
      const { probabilities, categoryOf } = uniformCategories(range);
      expect(probabilities).toHaveLength(BINS);
      expect(probabilities.reduce((sum, p) => sum + p, 0)).toBeCloseTo(1, 12);

      const sizes = probabilities.map((p) => Math.round(p * range));
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);

      // Межі інтервалів: перше значення інтервалу b – у b, останнє значення перед ним – у b − 1
      let start = 0;
      sizes.forEach((size, bin) => {
        expect(categoryOf(start)).toBe(bin);
        expect(categoryOf(start + size - 1)).toBe(bin);
        start += size;
      });
      expect(start).toBe(range);
    },
  );
});

describe('arrangements', () => {
  it('10 по 3: 10 · 9 · 8 = 720 різних трійок без повторів', () => {
    const all = arrangements(10, 3);
    expect(all).toHaveLength(720);
    expect(new Set(all.map((a) => a.join())).size).toBe(720);
    expect(all.every((a) => new Set(a).size === 3)).toBe(true);
  });
});

describe('експерименти', () => {
  const experiments = createExperiments();

  it('id унікальні; імовірності кожного експерименту додатні й у сумі 1', () => {
    expect(new Set(experiments.map((e) => e.id)).size).toBe(experiments.length);
    for (const experiment of experiments) {
      expect(experiment.probabilities.every((p) => p > 0)).toBe(true);
      expect(
        experiment.probabilities.reduce((sum, p) => sum + p, 0),
      ).toBeCloseTo(1, 9);
    }
  });

  it('20 000 операцій: коректні не відхилено, контроль із наївним % – відхилено', () => {
    const report = runAll(experiments, {
      seed: 'ci',
      operations: 20_000,
      alpha: 0.05,
    });
    expect(report.correctedAlpha).toBeCloseTo(0.05 / experiments.length, 12);
    expect(report.experiments.filter((e) => !e.asExpected)).toEqual([]);
    expect(report.ok).toBe(true);

    const control = report.experiments.find(
      (e) => e.id === 'control-naive-worst',
    );
    expect(control?.rejected).toBe(true);
    expect(control?.test.pValue).toBeLessThan(1e-100);
  });

  it('той самий seed → ті самі частоти й висновки', () => {
    const subset = experiments.filter((e) => e.id.startsWith('shuffle'));
    const run = () =>
      runAll(subset, {
        seed: 'repeat',
        operations: 2000,
        alpha: 0.05,
      }).experiments.map(({ id, test }) => ({ id, test }));
    expect(run()).toEqual(run());
  });
});

describe('runExperiment: помилка, а не статистика', () => {
  const options = { seed: 'x', operations: 100, alpha: 0.05 };
  const base: Experiment = {
    id: 'test',
    title: 'test',
    shouldDetect: false,
    probabilities: [0.5, 0.5],
    categoryOf: () => 0,
  };

  it('категорія поза переліком (повтор у Shuffle, result поза діапазоном) → RangeError', () => {
    expect(() =>
      runExperiment({ ...base, categoryOf: () => 2 }, options, 0.01),
    ).toThrow('impossible category 2');
    expect(() =>
      runExperiment({ ...base, categoryOf: () => -1 }, options, 0.01),
    ).toThrow(RangeError);
  });

  it('імовірності не в сумі 1 або нульові → RangeError', () => {
    expect(() =>
      runExperiment({ ...base, probabilities: [0.5, 0.4] }, options, 0.01),
    ).toThrow(RangeError);
    expect(() =>
      runExperiment({ ...base, probabilities: [1, 0] }, options, 0.01),
    ).toThrow(RangeError);
  });

  it('генератор, що завжди дає 0, – відхилено; очікування не виконано', () => {
    const report = runExperiment(base, options, 0.01);
    expect(report.rejected).toBe(true);
    expect(report.asExpected).toBe(false);
  });
});
