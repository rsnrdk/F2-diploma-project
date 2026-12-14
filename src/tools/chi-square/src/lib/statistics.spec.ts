import {
  chiSquareCriticalValue,
  chiSquarePValue,
  chiSquareStatistic,
  chiSquareTest,
  logGamma,
  mergeSmallCategories,
  upperRegularizedGamma,
} from './statistics';

/*
 * Еталони незалежні від реалізації:
 * - ln Γ для цілих і півцілих – точна сума логарифмів: Γ(n) = (n − 1)!, Γ(n + ½) = (n − ½)·…·½·√π;
 * - p-value для парного df = 2m має замкнену форму: e^(−x/2) · Σ_{j<m} (x/2)^j / j!;
 * - критичні значення – з таблиць розподілу χ² (NIST/SEMATECH e-Handbook, 1.3.6.7.4)
 */

/** ln Γ(x) для x = n або n + ½ – сумою логарифмів, без наближень */
function logGammaBySum(x: number): number {
  let sum = Number.isInteger(x) ? 0 : 0.5 * Math.log(Math.PI);
  for (let y = x - 1; y > 0; y -= 1) {
    sum += Math.log(y);
  }
  return sum;
}

/** P(χ² >= x) для df = 2m: e^(−x/2) · Σ (x/2)^j / j! – доданки в логарифмах, щоб не переповнитись */
function pValueEvenDf(x: number, df: number): number {
  const half = x / 2;
  let logTerm = -half; // j = 0
  let sum = Math.exp(logTerm);
  for (let j = 1; j < df / 2; j++) {
    logTerm += Math.log(half) - Math.log(j);
    sum += Math.exp(logTerm);
  }
  return sum;
}

describe('logGamma', () => {
  it.each([0.5, 1, 1.5, 2, 3.5, 10, 49.5, 500, 4999.5, 5000])(
    'ln Γ(%d) – як точна сума логарифмів',
    (x) => {
      const exact = logGammaBySum(x);
      expect(Math.abs(logGamma(x) - exact)).toBeLessThan(
        1e-12 * Math.max(1, Math.abs(exact)),
      );
    },
  );

  it('x < 0.5 → RangeError', () => {
    expect(() => logGamma(0.25)).toThrow(RangeError);
    expect(() => logGamma(Number.NaN)).toThrow(RangeError);
  });
});

describe('chiSquarePValue', () => {
  it.each([
    [2, 0.1],
    [2, 5.99],
    [10, 3],
    [10, 18.307],
    [10, 60],
    [100, 80],
    [100, 124.342],
    [100, 300],
    [720, 719],
    [10_000, 9800],
    [10_000, 10_233],
  ])('df = %d, χ² = %d – як замкнена форма', (df, x) => {
    const exact = pValueEvenDf(x, df);
    expect(Math.abs(chiSquarePValue(x, df) - exact)).toBeLessThan(
      1e-10 * Math.max(exact, 1e-300),
    );
  });

  it('df = 1: p = erfc(√(x/2)); для x = 3.841459 це 0.05', () => {
    expect(chiSquarePValue(3.841458820694124, 1)).toBeCloseTo(0.05, 12);
  });

  it('χ² = 0 → p = 1; величезний χ² → p = 0 без NaN', () => {
    expect(chiSquarePValue(0, 99)).toBe(1);
    expect(chiSquarePValue(1e6, 99)).toBe(0);
    expect(upperRegularizedGamma(49.5, -1)).toBe(1);
  });

  it('p-value спадає зі зростанням χ²', () => {
    const values = [50, 90, 99, 110, 123.2, 150].map((x) =>
      chiSquarePValue(x, 99),
    );
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });
});

describe('chiSquareCriticalValue', () => {
  it.each([
    [1, 3.841],
    [2, 5.991],
    [10, 18.307],
    [36, 50.998],
    [99, 123.225],
    [100, 124.342],
  ])('df = %d, alpha = 0.05 → %d (таблиця)', (df, table) => {
    expect(chiSquareCriticalValue(df, 0.05)).toBeCloseTo(table, 2);
  });

  it.each([1, 2, 36, 719, 3332, 9999])(
    'df = %d: P(χ² >= критичне) = alpha',
    (df) => {
      for (const alpha of [0.05, 0.01, 0.0036]) {
        const critical = chiSquareCriticalValue(df, alpha);
        expect(chiSquarePValue(critical, df)).toBeCloseTo(alpha, 9);
      }
    },
  );
});

describe('chiSquareStatistic', () => {
  it('Σ (O − E)² / E', () => {
    expect(
      chiSquareStatistic([
        { observed: 10, expected: 15 },
        { observed: 20, expected: 15 },
      ]),
    ).toBeCloseTo(50 / 15, 12);
  });

  it('частоти точно як очікувалося → 0', () => {
    expect(
      chiSquareStatistic([
        { observed: 3, expected: 3 },
        { observed: 7, expected: 7 },
      ]),
    ).toBe(0);
  });
});

describe('mergeSmallCategories', () => {
  it('сусідні категорії об’єднуються, поки в кожній не очікуватиметься >= 5', () => {
    expect(
      mergeSmallCategories([
        { observed: 1, expected: 2 },
        { observed: 4, expected: 3 },
        { observed: 9, expected: 10 },
        { observed: 2, expected: 1 },
      ]),
    ).toEqual([
      { observed: 5, expected: 5 },
      // Хвіст з expected 1 доданий до останньої
      { observed: 11, expected: 11 },
    ]);
  });

  it('великі категорії не змінюються; суми зберігаються', () => {
    const categories = [
      { observed: 7, expected: 6 },
      { observed: 5, expected: 6 },
    ];
    expect(mergeSmallCategories(categories)).toEqual(categories);
  });

  it('усі малі → одна категорія', () => {
    expect(
      mergeSmallCategories([
        { observed: 1, expected: 1 },
        { observed: 2, expected: 2 },
      ]),
    ).toEqual([{ observed: 3, expected: 3 }]);
  });
});

describe('chiSquareTest', () => {
  it('рівномірні частоти не відхиляються, зміщені – відхиляються', () => {
    const fair = chiSquareTest(
      [
        { observed: 5020, expected: 5000 },
        { observed: 4980, expected: 5000 },
      ],
      0.05,
    );
    expect(fair).toMatchObject({ categories: 2, degreesOfFreedom: 1 });
    expect(fair.statistic).toBeCloseTo(0.16, 12);
    expect(fair.pValue).toBeGreaterThan(0.05);

    const biased = chiSquareTest(
      [
        { observed: 6667, expected: 5000 },
        { observed: 3333, expected: 5000 },
      ],
      0.05,
    );
    expect(biased.statistic).toBeGreaterThan(biased.criticalValue);
    expect(biased.pValue).toBeLessThan(1e-100);
  });

  it('менше двох категорій після об’єднання → RangeError', () => {
    expect(() =>
      chiSquareTest(
        [
          { observed: 1, expected: 1 },
          { observed: 1, expected: 1 },
        ],
        0.05,
      ),
    ).toThrow(RangeError);
  });
});
