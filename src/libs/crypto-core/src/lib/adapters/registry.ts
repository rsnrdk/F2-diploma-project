import { type AnyAdapter, InvalidConfigError } from './adapter';
import { binaryAdapter } from './binary';
import { sectorAdapter } from './sector';
import { shuffleAdapter } from './shuffle';
import { thresholdAdapter } from './threshold';
import { weightedTableAdapter } from './weighted-table';

/**
 * gameType → (adapterVersion → адаптер). Нова версія логіки адаптера додається сюди поруч зі старою:
 * старі операції й далі перевіряються тією версією, з якою їх зроблено (08 §2).
 * Map, а не звичайний об'єкт: gameType "toString" чи "__proto__" не знайде нічого зайвого
 */
const ADAPTERS = new Map<string, ReadonlyMap<number, AnyAdapter>>([
  ['weighted_table', new Map<number, AnyAdapter>([[1, weightedTableAdapter]])],
  ['threshold', new Map<number, AnyAdapter>([[1, thresholdAdapter]])],
  ['binary', new Map<number, AnyAdapter>([[1, binaryAdapter]])],
  ['sector', new Map<number, AnyAdapter>([[1, sectorAdapter]])],
  ['shuffle', new Map<number, AnyAdapter>([[1, shuffleAdapter]])],
]);

/** Адаптер для gameType і adapterVersion конфігурації; невідомі → InvalidConfigError */
export function getAdapter(
  gameType: string,
  adapterVersion: number,
): AnyAdapter {
  const adapter = ADAPTERS.get(gameType)?.get(adapterVersion);
  if (adapter === undefined) {
    throw new InvalidConfigError(
      `unsupported gameType "${gameType}" with adapterVersion ${adapterVersion}`,
    );
  }
  return adapter;
}
