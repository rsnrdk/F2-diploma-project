import { type Experiment } from './experiments';
import { operationStreams } from './operations';
import { type ChiSquareResult, chiSquareTest } from './statistics';

export interface RunOptions {
  /** Seed експерименту: з ним запуск повторюється до біта */
  readonly seed: string;
  /** Операцій на кожен експеримент */
  readonly operations: number;
  /** Рівень значущості одного тесту (09 §9: 0.05) */
  readonly alpha: number;
}

export interface ExperimentReport {
  readonly id: string;
  readonly title: string;
  readonly shouldDetect: boolean;
  readonly seconds: number;
  readonly test: ChiSquareResult;
  /** Рівномірність відхилено на рівні alpha – як у процедурі 09 §9 */
  readonly rejected: boolean;
  /** Висновок з поправкою Бонферроні збігся з очікуваним */
  readonly asExpected: boolean;
}

export interface RunReport extends RunOptions {
  /** alpha / кількість тестів: шанс хоч одного хибного відхилення на всю серію <= alpha */
  readonly correctedAlpha: number;
  readonly experiments: readonly ExperimentReport[];
  /** Усі висновки з поправкою збіглися з очікуваними */
  readonly ok: boolean;
}

/** Сума імовірностей категорій – 1: інакше очікувані частоти вигадані */
function assertProbabilities(experiment: Experiment): void {
  const sum = experiment.probabilities.reduce((total, p) => total + p, 0);
  if (
    Math.abs(sum - 1) > 1e-9 ||
    experiment.probabilities.some((p) => !(p > 0))
  ) {
    throw new RangeError(
      `${experiment.id}: probabilities must be positive and sum to 1`,
    );
  }
}

/**
 * Один експеримент: operations операцій → частоти категорій → тест χ².
 * Категорія поза переліком (повтор у Shuffle, result поза діапазоном) – не статистика,
 * а доведена помилка, тому одразу виняток
 */
export function runExperiment(
  experiment: Experiment,
  options: RunOptions,
  correctedAlpha: number,
): ExperimentReport {
  assertProbabilities(experiment);
  const started = performance.now();

  const counts = experiment.probabilities.map((probability) => ({
    expected: probability * options.operations,
    observed: 0,
  }));
  // Кожен експеримент – власні server_seed: експерименти незалежні між собою
  for (const stream of operationStreams(
    `${options.seed}:${experiment.id}`,
    options.operations,
  )) {
    const category = experiment.categoryOf(stream);
    const count = counts[category];
    if (count === undefined) {
      throw new RangeError(`${experiment.id}: impossible category ${category}`);
    }
    count.observed += 1;
  }

  const test = chiSquareTest(counts, options.alpha);
  return {
    id: experiment.id,
    title: experiment.title,
    shouldDetect: experiment.shouldDetect,
    seconds: (performance.now() - started) / 1000,
    test,
    rejected: test.pValue < options.alpha,
    asExpected: test.pValue < correctedAlpha === experiment.shouldDetect,
  };
}

/** Усі експерименти підряд; onReport – щоб друкувати рядок, щойно експеримент завершився */
export function runAll(
  experiments: readonly Experiment[],
  options: RunOptions,
  onReport: (report: ExperimentReport) => void = () => undefined,
): RunReport {
  const correctedAlpha = options.alpha / experiments.length;
  const reports = experiments.map((experiment) => {
    const report = runExperiment(experiment, options, correctedAlpha);
    onReport(report);
    return report;
  });
  return {
    ...options,
    correctedAlpha,
    experiments: reports,
    ok: reports.every((report) => report.asExpected),
  };
}
