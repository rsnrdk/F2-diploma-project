/*
 * Тест χ² (хі-квадрат) згоди: чи можна вважати спостережені частоти випадковим
 * відхиленням від очікуваних (09 §9). Без залежностей: потрібні лише логарифм
 * гамма-функції і неповна гамма-функція – класичні алгоритми з Numerical Recipes, гл. 6
 */

/** Категорія: скільки разів випала і скільки разів мала б випасти в середньому */
export interface Category {
  readonly observed: number;
  readonly expected: number;
}

export interface ChiSquareResult {
  /** Скільки категорій лишилося після об'єднання малих */
  readonly categories: number;
  /** χ² = Σ (observed − expected)² / expected */
  readonly statistic: number;
  /** Категорій − 1: параметрів розподілу з даних не оцінюємо, вони відомі заздалегідь */
  readonly degreesOfFreedom: number;
  /** Імовірність отримати χ² не менше за спостережене, якщо розподіл справді очікуваний */
  readonly pValue: number;
  /** Межа χ² на рівні значущості alpha: більше – гіпотезу відхилено */
  readonly criticalValue: number;
}

/**
 * Найменша очікувана частота категорії. Розподіл χ² – наближення, і воно добре
 * лише тоді, коли в кожній категорії очікується хоча б кілька випадань
 */
export const MIN_EXPECTED = 5;

/** Точність рядів і ланцюгових дробів: відносна, близька до точності double */
const EPSILON = 1e-15;
const MAX_ITERATIONS = 100_000;
/** Замість нуля в знаменнику ланцюгового дробу */
const TINY = 1e-300;

export function chiSquareStatistic(categories: readonly Category[]): number {
  return categories.reduce(
    (sum, { observed, expected }) =>
      sum + (observed - expected) ** 2 / expected,
    0,
  );
}

/**
 * Об'єднує сусідні категорії, поки в кожній не очікуватиметься хоча б minExpected.
 * Межі залежать лише від expected, тобто відомі ДО експерименту, – тест лишається чесним
 */
export function mergeSmallCategories(
  categories: readonly Category[],
  minExpected = MIN_EXPECTED,
): Category[] {
  const merged: Category[] = [];
  let observed = 0;
  let expected = 0;
  for (const category of categories) {
    observed += category.observed;
    expected += category.expected;
    if (expected >= minExpected) {
      merged.push({ observed, expected });
      observed = 0;
      expected = 0;
    }
  }
  // Хвіст, якому не вистачило до minExpected, додається до останньої категорії
  if (expected > 0 || observed > 0) {
    const last = merged.pop() ?? { observed: 0, expected: 0 };
    merged.push({
      observed: last.observed + observed,
      expected: last.expected + expected,
    });
  }
  return merged;
}

// Наближення Ланцоша (g = 7, 9 коефіцієнтів): відносна похибка ~1e-15 для x >= 0.5
const LANCZOS_G = 7;
const LANCZOS_FIRST = 0.99999999999980993;
const LANCZOS_REST = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012,
  9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** ln Γ(x) для x >= 0.5. Тут x = df / 2, тож менших значень не буває */
export function logGamma(x: number): number {
  if (!(x >= 0.5)) {
    throw new RangeError('logGamma is implemented for x >= 0.5');
  }
  const series = LANCZOS_REST.reduce(
    (sum, coefficient, k) => sum + coefficient / (x + k),
    LANCZOS_FIRST,
  );
  const t = x - 0.5 + LANCZOS_G;
  return (
    0.5 * Math.log(2 * Math.PI) + (x - 0.5) * Math.log(t) - t + Math.log(series)
  );
}

/**
 * Q(a, x) = Γ(a, x) / Γ(a) – верхня регуляризована неповна гамма-функція.
 * Для x < a + 1 швидко сходиться ряд для P = 1 − Q, інакше – ланцюговий дріб для Q.
 * Дріб рахує Q напряму, тож навіть мізерні p-value (1e-100) не губляться в 1 − P
 */
export function upperRegularizedGamma(a: number, x: number): number {
  if (x <= 0) {
    return 1;
  }
  const logPrefix = a * Math.log(x) - x - logGamma(a);

  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n < MAX_ITERATIONS; n++) {
      term *= x / (a + n);
      sum += term;
      if (term < sum * EPSILON) {
        return 1 - sum * Math.exp(logPrefix);
      }
    }
  } else {
    // Модифікований метод Лентца
    let b = x + 1 - a;
    let c = 1 / TINY;
    let d = 1 / b;
    let h = d;
    for (let n = 1; n < MAX_ITERATIONS; n++) {
      const an = -n * (n - a);
      b += 2;
      d = an * d + b;
      if (Math.abs(d) < TINY) {
        d = TINY;
      }
      c = b + an / c;
      if (Math.abs(c) < TINY) {
        c = TINY;
      }
      d = 1 / d;
      const delta = d * c;
      h *= delta;
      if (Math.abs(delta - 1) < EPSILON) {
        return Math.exp(logPrefix) * h;
      }
    }
  }
  throw new Error(`incomplete gamma did not converge for a=${a}, x=${x}`);
}

/** P(χ² >= statistic) для розподілу χ² з df ступенями свободи */
export function chiSquarePValue(statistic: number, df: number): number {
  return upperRegularizedGamma(df / 2, statistic / 2);
}

/** Критичне значення: x, для якого P(χ² >= x) = alpha. p-value спадає з x – бісекція */
export function chiSquareCriticalValue(df: number, alpha: number): number {
  let low = 0;
  let high = df + 10 * Math.sqrt(2 * df) + 10;
  while (chiSquarePValue(high, df) > alpha) {
    high *= 2;
  }
  for (let i = 0; i < 200 && high - low > 1e-12 * high; i++) {
    const middle = (low + high) / 2;
    if (chiSquarePValue(middle, df) > alpha) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

/** Повний тест: об'єднання малих категорій → χ² → p-value і критичне значення */
export function chiSquareTest(
  categories: readonly Category[],
  alpha: number,
): ChiSquareResult {
  const merged = mergeSmallCategories(categories);
  if (merged.length < 2) {
    throw new RangeError('chi-square test needs at least 2 categories');
  }
  const statistic = chiSquareStatistic(merged);
  const degreesOfFreedom = merged.length - 1;
  return {
    categories: merged.length,
    statistic,
    degreesOfFreedom,
    pValue: chiSquarePValue(statistic, degreesOfFreedom),
    criticalValue: chiSquareCriticalValue(degreesOfFreedom, alpha),
  };
}
