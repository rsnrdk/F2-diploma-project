import { InvalidConfigError } from './adapter';
import { binaryAdapter } from './binary';
import { getAdapter } from './registry';
import { sectorAdapter } from './sector';
import { shuffleAdapter } from './shuffle';
import { thresholdAdapter } from './threshold';
import { weightedTableAdapter } from './weighted-table';

describe('getAdapter', () => {
  it.each([
    ['weighted_table', weightedTableAdapter],
    ['threshold', thresholdAdapter],
    ['binary', binaryAdapter],
    ['sector', sectorAdapter],
    ['shuffle', shuffleAdapter],
  ])('%s, версія 1', (gameType, adapter) => {
    expect(getAdapter(gameType, 1)).toBe(adapter);
  });

  it.each([
    ['невідомий gameType', 'dice', 1],
    ['назва з великої літери', 'Binary', 1],
    ['невідома версія', 'binary', 2],
    ['версія 0', 'binary', 0],
    ['поле прототипу', 'toString', 1],
    ['__proto__', '__proto__', 1],
  ])('відхиляє: %s', (_name, gameType, adapterVersion) => {
    expect(() => getAdapter(gameType, adapterVersion)).toThrow(
      InvalidConfigError,
    );
  });
});
