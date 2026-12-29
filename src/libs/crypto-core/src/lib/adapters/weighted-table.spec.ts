import { NumberStream } from '../number-stream/number-stream';
import { InvalidConfigError, type JsonObject } from './adapter';
import {
  type WeightedTableConfig,
  weightedTableAdapter,
} from './weighted-table';

// Тестові вектори з 08 §5; таблиця з 03, крок 1
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

// Тіло POST /prize-tables з 03, крок 1
const RAW_TABLE: JsonObject = {
  gameId: 'prizes_testname',
  gameType: 'weighted_table',
  adapterVersion: 1,
  totalRange: 10000,
  costOfEntry: 5.0,
  items: [
    {
      prizeId: 'sticker',
      name: 'Наліпка',
      rangeStart: 0,
      rangeEnd: 5999,
      value: 0.5,
    },
    {
      prizeId: 'tshirt',
      name: 'Футболка',
      rangeStart: 6000,
      rangeEnd: 9499,
      value: 12.0,
    },
    {
      prizeId: 'laptop',
      name: 'Ноутбук',
      rangeStart: 9500,
      rangeEnd: 9999,
      value: 450.0,
    },
  ],
};

const TABLE: WeightedTableConfig = weightedTableAdapter.parseConfig(RAW_TABLE);

type RawItem = Record<string, string | number>;

/** RAW_TABLE із заміненими items */
function withItems(items: RawItem[]): JsonObject {
  return { ...RAW_TABLE, items };
}

function item(prizeId: string, rangeStart: number, rangeEnd: number): RawItem {
  return { prizeId, name: prizeId, rangeStart, rangeEnd, value: 1 };
}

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
        ...TABLE,
        items: TABLE.items.slice(0, 1),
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

  describe('parseConfig (03, крок 2)', () => {
    it('повертає поля, які читає адаптер', () => {
      expect(TABLE).toEqual({
        totalRange: 10000,
        costOfEntry: 5,
        items: [
          {
            prizeId: 'sticker',
            name: 'Наліпка',
            rangeStart: 0,
            rangeEnd: 5999,
            value: 0.5,
          },
          {
            prizeId: 'tshirt',
            name: 'Футболка',
            rangeStart: 6000,
            rangeEnd: 9499,
            value: 12,
          },
          {
            prizeId: 'laptop',
            name: 'Ноутбук',
            rangeStart: 9500,
            rangeEnd: 9999,
            value: 450,
          },
        ],
      });
    });

    it('порядок items не важливий: перевірка сортує за rangeStart', () => {
      const shuffled = withItems([
        item('c', 9500, 9999),
        item('a', 0, 5999),
        item('b', 6000, 9499),
      ]);
      expect(() => weightedTableAdapter.parseConfig(shuffled)).not.toThrow();
    });

    it('приймає один приз на весь діапазон і однозначні діапазони', () => {
      expect(() =>
        weightedTableAdapter.parseConfig(withItems([item('all', 0, 9999)])),
      ).not.toThrow();
      expect(() =>
        weightedTableAdapter.parseConfig({
          ...withItems([item('a', 0, 0), item('b', 1, 1)]),
          totalRange: 2,
        }),
      ).not.toThrow();
    });

    it('totalRange від 2 до 2^32: межі перевіряє саме правило totalRange', () => {
      const fullTable = (totalRange: number) => ({
        ...withItems([item('all', 0, totalRange - 1)]),
        totalRange,
      });
      expect(() =>
        weightedTableAdapter.parseConfig(fullTable(2 ** 32)),
      ).not.toThrow();
      for (const totalRange of [1, 2 ** 32 + 1]) {
        expect(() =>
          weightedTableAdapter.parseConfig(fullTable(totalRange)),
        ).toThrow('totalRange must be an integer from 2 to 4294967296');
      }
    });

    it.each([
      ['2.1 перетин', [item('a', 0, 6000), item('b', 6000, 9999)], 'overlaps'],
      [
        '2.1 вкладений діапазон',
        [item('a', 0, 9999), item('b', 100, 200)],
        'overlaps',
      ],
      [
        '2.2 дірка всередині',
        [item('a', 0, 5999), item('b', 6001, 9999)],
        'values 6000 to 6000 are not covered',
      ],
      [
        '2.2 дірка на початку',
        [item('a', 1, 9999)],
        'values 0 to 0 are not covered',
      ],
      [
        '2.2 дірка в кінці',
        [item('a', 0, 9998)],
        'values 9999 to 9999 are not covered',
      ],
      [
        '2.3 повтор prizeId',
        [item('a', 0, 4999), item('a', 5000, 9999)],
        'prizeId must be unique',
      ],
      [
        '2.4 rangeStart > rangeEnd',
        [item('a', 0, 9999), item('b', 500, 400)],
        'rangeStart 500 is greater than rangeEnd 400',
      ],
      [
        '2.4 rangeEnd = totalRange',
        [item('a', 0, 10000)],
        'rangeEnd must be an integer from 0 to 9999',
      ],
      [
        "2.4 від'ємний rangeStart",
        [item('a', -1, 9999)],
        'rangeStart must be an integer',
      ],
      ['порожня таблиця', [], 'items must be an array'],
    ])('відхиляє: %s', (_name, items, message) => {
      expect(() => weightedTableAdapter.parseConfig(withItems(items))).toThrow(
        message,
      );
    });

    it.each([
      ['totalRange = 1', { totalRange: 1 }],
      ['totalRange > 2^32', { totalRange: 2 ** 32 + 1 }],
      ['дробовий totalRange', { totalRange: 100.5 }],
      ['costOfEntry = 0', { costOfEntry: 0 }],
      ["від'ємний costOfEntry", { costOfEntry: -5 }],
      ['costOfEntry рядком', { costOfEntry: '5.00' }],
      ['items не масив', { items: 'sticker' }],
    ])('відхиляє: %s', (_name, patch) => {
      expect(() =>
        weightedTableAdapter.parseConfig({ ...RAW_TABLE, ...patch }),
      ).toThrow(InvalidConfigError);
    });

    it.each([
      ['без prizeId', { name: 'x', rangeStart: 0, rangeEnd: 9999, value: 1 }],
      [
        'порожній name',
        { prizeId: 'a', name: '', rangeStart: 0, rangeEnd: 9999, value: 1 },
      ],
      [
        "від'ємний value",
        { prizeId: 'a', name: 'a', rangeStart: 0, rangeEnd: 9999, value: -1 },
      ],
      [
        'prizeId із пробілом',
        { prizeId: 'a b', name: 'a', rangeStart: 0, rangeEnd: 9999, value: 1 },
      ],
      [
        'керівний символ у name',
        { prizeId: 'a', name: '\0', rangeStart: 0, rangeEnd: 9999, value: 1 },
      ],
    ])('відхиляє приз: %s', (_name, prize) => {
      expect(() =>
        weightedTableAdapter.parseConfig(withItems([prize])),
      ).toThrow(InvalidConfigError);
    });
  });

  it('1000 призів приймає, 1001 – ні', () => {
    const table = (count: number) => ({
      totalRange: count,
      costOfEntry: 1,
      items: Array.from({ length: count }, (_, i) => item(`p${i}`, i, i)),
    });
    expect(weightedTableAdapter.parseConfig(table(1000)).items).toHaveLength(
      1000,
    );
    expect(() => weightedTableAdapter.parseConfig(table(1001))).toThrow(
      'items must be an array of 1 to 1000 objects',
    );
  });

  describe('deriveFields (03, крок 3)', () => {
    it('нескінченний expectedReturn – помилка: у JSON такого числа немає', () => {
      const table = { ...TABLE, costOfEntry: 1e-300 };
      expect(() =>
        weightedTableAdapter.deriveFields({
          ...table,
          items: table.items.map((prize) => ({ ...prize, value: 1e300 })),
        }),
      ).toThrow(new InvalidConfigError('expectedReturn is too large'));
    });

    it('probability і expectedReturn з прикладу 03', () => {
      expect(weightedTableAdapter.deriveFields(TABLE)).toEqual({
        items: [
          {
            prizeId: 'sticker',
            name: 'Наліпка',
            rangeStart: 0,
            rangeEnd: 5999,
            probability: 0.6,
            value: 0.5,
          },
          {
            prizeId: 'tshirt',
            name: 'Футболка',
            rangeStart: 6000,
            rangeEnd: 9499,
            probability: 0.35,
            value: 12,
          },
          {
            prizeId: 'laptop',
            name: 'Ноутбук',
            rangeStart: 9500,
            rangeEnd: 9999,
            probability: 0.05,
            value: 450,
          },
        ],
        expectedReturn: 5.4,
      });
    });

    it('probability рахується з ширини діапазону, включно з обома межами', () => {
      const config = weightedTableAdapter.parseConfig({
        ...withItems([item('a', 0, 0), item('b', 1, 3)]),
        totalRange: 4,
      });
      const derived = weightedTableAdapter.deriveFields(config);
      expect(derived['items']).toEqual([
        expect.objectContaining({ probability: 0.25 }),
        expect.objectContaining({ probability: 0.75 }),
      ]);
    });
  });
});
