import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createExperiments } from './lib/experiments';
import { formatExperiment, formatHeader, formatSummary } from './lib/report';
import { runAll } from './lib/run';

/*
 * Тест χ² для кожного адаптера (09 §9, 11 §12).
 *   npx nx run chi-square:run --outputStyle=stream
 *   npx nx run chi-square:run --outputStyle=stream --operations=10000000 --seed=<hex> --only=shuffle --out=results.json
 * Код виходу 1, якщо хоч один висновок не такий, як очікувалося
 */

const { values } = parseArgs({
  options: {
    operations: { type: 'string', default: '1000000' },
    seed: { type: 'string' },
    only: { type: 'string', multiple: true },
    out: { type: 'string' },
  },
});

const operations = Number(values.operations);
if (!Number.isSafeInteger(operations) || operations < 1) {
  throw new RangeError('--operations must be a positive integer');
}
// Без --seed – випадковий; друкується, щоб запуск можна було повторити
const seed = values.seed ?? randomBytes(16).toString('hex');
const only = values.only ?? [];
const experiments = createExperiments().filter(
  (experiment) =>
    only.length === 0 ||
    only.some((prefix) => experiment.id.startsWith(prefix)),
);
if (experiments.length === 0) {
  throw new RangeError(`no experiments match --only=${only.join(',')}`);
}

console.log(
  `Тест χ²: експериментів – ${experiments.length}, операцій у кожному – ${operations.toLocaleString('uk-UA')}, seed ${seed}`,
);
console.log('');
for (const experiment of experiments) {
  console.log(`${experiment.id.padEnd(22)} ${experiment.title}`);
}
console.log('');
console.log(formatHeader());

const report = runAll(experiments, { seed, operations, alpha: 0.05 }, (row) =>
  console.log(formatExperiment(row)),
);

console.log('');
for (const line of formatSummary(report)) {
  console.log(line);
}
const seconds = report.experiments.reduce((sum, e) => sum + e.seconds, 0);
console.log(`Час: ${seconds.toFixed(1)} с`);
console.log(
  `Повторити: npx nx run chi-square:run --outputStyle=stream --seed=${seed} --operations=${operations}`,
);

if (values.out !== undefined) {
  writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Результати: ${values.out}`);
}
process.exitCode = report.ok ? 0 : 1;
