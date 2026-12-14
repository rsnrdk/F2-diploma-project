import { type ExperimentReport, type RunReport } from './run';

/** Ширина колонок таблиці; id – найдовший серед експериментів */
const COLUMNS = [
  ['експеримент', 22],
  ['категорій', 10],
  ['df', 6],
  ['χ²', 12],
  ['критичне', 12],
  ['p-value', 10],
  ['висновок', 14],
  ['очікувано', 10],
] as const;

function row(cells: readonly string[]): string {
  return cells
    .map((cell, i) => {
      const width = COLUMNS[i]?.[1] ?? 0;
      // Перша колонка – по лівому краю, числа – по правому
      return i === 0 ? cell.padEnd(width) : cell.padStart(width);
    })
    .join(' ');
}

export function formatHeader(): string {
  return row(COLUMNS.map(([name]) => name));
}

/** Мізерні p-value – експонентою; 0 означає менше за найменший double */
export function formatPValue(p: number): string {
  if (p === 0) {
    return '< 1e-300';
  }
  return p < 1e-4 ? p.toExponential(1) : p.toFixed(4);
}

export function formatExperiment(report: ExperimentReport): string {
  const { test } = report;
  return row([
    report.id,
    String(test.categories),
    String(test.degreesOfFreedom),
    test.statistic.toFixed(2),
    test.criticalValue.toFixed(2),
    formatPValue(test.pValue),
    report.rejected ? 'ВІДХИЛЕНО' : 'не відхилено',
    report.asExpected ? 'так' : 'НІ',
  ]);
}

/** Підсумок під таблицею */
export function formatSummary(report: RunReport): string[] {
  const correct = report.experiments.filter((e) => !e.shouldDetect);
  const falseAlarms = correct.filter((e) => e.rejected).length;
  const failed = report.experiments.filter((e) => !e.asExpected);
  return [
    `Відхилено на рівні ${report.alpha} серед коректних: ${falseAlarms} з ${correct.length} ` +
      `(випадково очікується в середньому ${(correct.length * report.alpha).toFixed(1)})`,
    failed.length === 0
      ? `Усі висновки з поправкою Бонферроні (α' = ${report.correctedAlpha.toPrecision(2)}) як очікувалося`
      : `НЕ як очікувалося (α' = ${report.correctedAlpha.toPrecision(2)}): ${failed.map((e) => e.id).join(', ')}`,
  ];
}
