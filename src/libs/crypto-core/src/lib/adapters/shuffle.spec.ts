import { NumberStream } from '../number-stream/number-stream';
import {
  InvalidConfigError,
  InvalidRollParamsError,
  type JsonObject,
} from './adapter';
import { type ShuffleConfig, shuffleAdapter } from './shuffle';

// Тестовий вектор з 08 §10
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

const RAW_CONFIG: JsonObject = {
  gameType: 'shuffle',
  adapterVersion: 1,
  prizes: [
    { rank: 1, prizeId: 'laptop', name: 'Ноутбук' },
    { rank: 2, prizeId: 'phone', name: 'Телефон' },
    { rank: 3, prizeId: 'headset', name: 'Навушники' },
  ],
};

const CONFIG: ShuffleConfig = shuffleAdapter.parseConfig(RAW_CONFIG);

/** k призів у формі JSON: ранги 1 … k */
function rawPrizes(k: number) {
  return Array.from({ length: k }, (_, i) => ({
    rank: i + 1,
    prizeId: `prize_${i + 1}`,
    name: `Приз ${i + 1}`,
  }));
}

/** Конфігурація з k призами */
function configWith(k: number): ShuffleConfig {
  return shuffleAdapter.parseConfig({ prizes: rawPrizes(k) });
}

function drawFor(nonce: number, config: ShuffleConfig, poolSize: number) {
  const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
  return shuffleAdapter.draw(stream, config, { poolSize });
}

describe('shuffleAdapter', () => {
  describe('вектор з 08 §10 (N = 10, K = 3, nonce 0)', () => {
    it('draw → result [9, 6, 6]', () => {
      expect(drawFor(0, CONFIG, 10)).toEqual([9, 6, 6]);
    });

    it('resolve → picks [9, 7, 8]', () => {
      expect(
        shuffleAdapter.resolve([9, 6, 6], CONFIG, { poolSize: 10 }),
      ).toEqual({ picks: [9, 7, 8] });
    });
  });

  describe('resolve', () => {
    it('u = 0 на кожному кроці бере елементи по порядку', () => {
      expect(
        shuffleAdapter.resolve([0, 0, 0], CONFIG, { poolSize: 10 }),
      ).toEqual({ picks: [0, 1, 2] });
    });

    it('K = N: повна перестановка пулу без повторів', () => {
      const config = configWith(10);
      const result = drawFor(5, config, 10);
      const { picks } = shuffleAdapter.resolve(result, config, {
        poolSize: 10,
      });
      expect([...picks].sort((a, b) => a - b)).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
      ]);
      expect(result[9]).toBe(0); // останній крок: діапазон 1
    });

    it('N = 2^32 працює без масиву на весь пул', () => {
      const poolSize = 2 ** 32;
      const result = drawFor(0, CONFIG, poolSize);
      const { picks } = shuffleAdapter.resolve(result, CONFIG, { poolSize });
      expect(new Set(picks).size).toBe(3);
      for (const pick of picks) {
        expect(pick).toBeGreaterThanOrEqual(0);
        expect(pick).toBeLessThan(poolSize);
      }
    });

    it.each([
      ['замало чисел', [9, 6]],
      ['забагато чисел', [9, 6, 6, 0]],
      ['u_0 = N', [10, 0, 0]],
      ['u_2 = N - 2', [0, 0, 8]],
      ["від'ємне", [0, -1, 0]],
      ['дробове', [0, 0.5, 0]],
    ])('відхиляє result: %s', (_name, result) => {
      expect(() =>
        shuffleAdapter.resolve(result, CONFIG, { poolSize: 10 }),
      ).toThrow(RangeError);
    });
  });

  describe('parseRollParams', () => {
    it('приймає K <= poolSize <= 2^32 і ігнорує додаткові поля', () => {
      expect(shuffleAdapter.parseRollParams(CONFIG, { poolSize: 3 })).toEqual({
        poolSize: 3,
      });
      expect(
        shuffleAdapter.parseRollParams(CONFIG, {
          poolSize: 2 ** 32,
          drandRound: 34471357,
        }),
      ).toEqual({ poolSize: 2 ** 32 });
    });

    it.each([
      ['без poolSize', {}],
      ['poolSize < K', { poolSize: 2 }],
      ['poolSize > 2^32', { poolSize: 2 ** 32 + 1 }],
      ['poolSize рядком', { poolSize: '10' }],
    ])('відхиляє: %s', (_name, rollParams) => {
      expect(() => shuffleAdapter.parseRollParams(CONFIG, rollParams)).toThrow(
        InvalidRollParamsError,
      );
    });
  });

  describe('parseConfig', () => {
    it('повертає призи за рангами', () => {
      expect(CONFIG).toEqual({
        prizes: [
          { rank: 1, prizeId: 'laptop', name: 'Ноутбук' },
          { rank: 2, prizeId: 'phone', name: 'Телефон' },
          { rank: 3, prizeId: 'headset', name: 'Навушники' },
        ],
      });
    });

    it('приймає від 1 до 1000 призів', () => {
      expect(() =>
        shuffleAdapter.parseConfig({ prizes: rawPrizes(1) }),
      ).not.toThrow();
      expect(() =>
        shuffleAdapter.parseConfig({ prizes: rawPrizes(1000) }),
      ).not.toThrow();
    });

    it.each([
      ['без призів', { prizes: [] }],
      ['1001 приз', { prizes: rawPrizes(1001) }],
      ['prizes не масив', { prizes: 'laptop' }],
      ['приз не об’єкт', { prizes: ['laptop'] }],
      [
        'ранги не з 1',
        { prizes: [{ rank: 2, prizeId: 'laptop', name: 'Ноутбук' }] },
      ],
      [
        'ранги не по порядку',
        {
          prizes: [
            { rank: 2, prizeId: 'phone', name: 'Телефон' },
            { rank: 1, prizeId: 'laptop', name: 'Ноутбук' },
          ],
        },
      ],
      ['без prizeId', { prizes: [{ rank: 1, name: 'Ноутбук' }] }],
      ['без name', { prizes: [{ rank: 1, prizeId: 'laptop' }] }],
      [
        'кирилиця в prizeId',
        { prizes: [{ rank: 1, prizeId: 'ноутбук', name: 'Ноутбук' }] },
      ],
      [
        'керівний символ у name',
        { prizes: [{ rank: 1, prizeId: 'laptop', name: 'a\tb' }] },
      ],
    ])('відхиляє: %s', (_name, raw) => {
      expect(() => shuffleAdapter.parseConfig(raw)).toThrow(InvalidConfigError);
    });
  });
});
