import {
  formatExperiment,
  formatHeader,
  formatPValue,
  formatSummary,
} from './report';
import { type ExperimentReport, type RunReport } from './run';

function experimentReport(
  id: string,
  shouldDetect: boolean,
  pValue: number,
): ExperimentReport {
  return {
    id,
    title: id,
    shouldDetect,
    seconds: 1,
    test: {
      categories: 37,
      statistic: 29.79,
      degreesOfFreedom: 36,
      pValue,
      criticalValue: 50.998,
    },
    rejected: pValue < 0.05,
    asExpected: pValue < 0.01 === shouldDetect,
  };
}

function runReport(experiments: ExperimentReport[]): RunReport {
  return {
    seed: 's',
    operations: 100,
    alpha: 0.05,
    correctedAlpha: 0.01,
    experiments,
    ok: experiments.every((e) => e.asExpected),
  };
}

describe('report', () => {
  it('p-value: звичайні – 4 знаки, мізерні – експонентою, 0 – як «менше за double»', () => {
    expect(formatPValue(0.75781)).toBe('0.7578');
    expect(formatPValue(3.2e-7)).toBe('3.2e-7');
    expect(formatPValue(0)).toBe('< 1e-300');
  });

  it('рядок таблиці: колонки вирівняні під заголовком', () => {
    const line = formatExperiment(experimentReport('sector', false, 0.7578));
    expect(line).toHaveLength(formatHeader().length);
    expect(line).toMatch(
      /^sector\s+37\s+36\s+29\.79\s+51\.00\s+0\.7578\s+не відхилено\s+так$/,
    );
    expect(formatExperiment(experimentReport('control', true, 0))).toMatch(
      /< 1e-300\s+ВІДХИЛЕНО\s+так$/,
    );
  });

  it('підсумок: хибні відхилення серед коректних і що не як очікувалося', () => {
    const ok = runReport([
      experimentReport('a', false, 0.03),
      experimentReport('b', false, 0.5),
      experimentReport('control', true, 0),
    ]);
    expect(formatSummary(ok)).toEqual([
      'Відхилено на рівні 0.05 серед коректних: 1 з 2 (випадково очікується в середньому 0.1)',
      "Усі висновки з поправкою Бонферроні (α' = 0.010) як очікувалося",
    ]);

    const failed = runReport([experimentReport('a', false, 0.001)]);
    expect(formatSummary(failed)[1]).toBe("НЕ як очікувалося (α' = 0.010): a");
  });
});
