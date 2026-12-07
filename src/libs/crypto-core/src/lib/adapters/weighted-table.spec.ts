import { NumberStream } from '../number-stream/number-stream';
import {
  type WeightedTableConfig,
  weightedTableAdapter,
} from './weighted-table';

// Тестові вектори з 08 §5; таблиця з 03, крок 1
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

const TABLE: WeightedTableConfig = {
  totalRange: 10000,
  items: [
    { prizeId: 'sticker', rangeStart: 0, rangeEnd: 5999 },
    { prizeId: 'tshirt', rangeStart: 6000, rangeEnd: 9499 },
    { prizeId: 'laptop', rangeStart: 9500, rangeEnd: 9999 },
  ],
};

function drawFor(nonce: number, config: WeightedTableConfig) {
  const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
  return weightedTableAdapter.draw(stream, config, {});
}

describe('weightedTableAdapter', () => {
  describe('draw + resolve: вектори з 08 §5', () => {
    it.each([
      [0, 1199, 'sticker'],
      [2, 9950, 'laptop'],
      [3, 7541, 'tshirt'],
    ])('nonce %i → result %i → %s', (nonce, expectedResult, prizeId) => {
      const result = drawFor(nonce, TABLE);
      expect(result).toBe(expectedResult);
      expect(weightedTableAdapter.resolve(result, TABLE, {})).toEqual({
        prizeId,
      });
    });
  });

  it('draw бере діапазон із totalRange', () => {
    // той самий чанк 3 171 041 199, але RANGE = 37 → 7 (08 §9)
    expect(drawFor(0, { ...TABLE, totalRange: 37 })).toBe(7);
  });

  describe('resolve', () => {
    it.each([
      [0, 'sticker'],
      [5999, 'sticker'],
      [6000, 'tshirt'],
      [9499, 'tshirt'],
      [9500, 'laptop'],
      [9999, 'laptop'],
    ])('межі діапазонів включні: %i → %s', (result, prizeId) => {
      expect(weightedTableAdapter.resolve(result, TABLE, {})).toEqual({
        prizeId,
      });
    });

    it.each([-1, 10000, 1.5])('відхиляє result %p', (result) => {
      expect(() => weightedTableAdapter.resolve(result, TABLE, {})).toThrow(
        RangeError,
      );
    });

    it('таблиця з діркою – помилка, а не "порожній" приз', () => {
      const withHole: WeightedTableConfig = {
        totalRange: 10000,
        items: [{ prizeId: 'sticker', rangeStart: 0, rangeEnd: 5999 }],
      };
      expect(() => weightedTableAdapter.resolve(7541, withHole, {})).toThrow(
        'no prize covers result 7541',
      );
    });
  });

  it('parseRollParams: параметрів немає, додаткові поля ігноруються (08 §3)', () => {
    expect(weightedTableAdapter.parseRollParams(TABLE, {})).toEqual({});
    expect(
      weightedTableAdapter.parseRollParams(TABLE, { drandRound: 34471357 }),
    ).toEqual({});
  });
});
