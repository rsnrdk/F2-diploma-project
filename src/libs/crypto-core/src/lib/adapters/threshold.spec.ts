import { NumberStream } from '../number-stream/number-stream';
import { InvalidConfigError, InvalidRollParamsError } from './adapter';
import { type ThresholdConfig, thresholdAdapter } from './threshold';

// Тестові вектори з 08 §6 і §9
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

const CONFIG: ThresholdConfig = {
  range: 10000,
  margin: 100,
  minWinCount: 100,
  maxWinCount: 9800,
};

function drawFor(nonce: number) {
  const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
  return thresholdAdapter.draw(stream, CONFIG, {
    direction: 'under',
    target: 5000,
  });
}

describe('thresholdAdapter', () => {
  describe('draw', () => {
    it.each([
      [0, 1199],
      [2, 9950],
      [3, 7541],
    ])('nonce %i → result %i (08 §9)', (nonce, expected) => {
      expect(drawFor(nonce)).toBe(expected);
    });
  });

  it('draw бере діапазон із config.range', () => {
    // той самий чанк 3 171 041 199, але RANGE = 37 → 7 (08 §9)
    const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, 0);
    const params = { direction: 'under', target: 10 } as const;
    expect(
      thresholdAdapter.draw(stream, { ...CONFIG, range: 37 }, params),
    ).toBe(7);
  });

  describe('resolve: приклад з 08 §6 (nonce 3, result 7541)', () => {
    it('under 5000 → програш (множник був би 19800 = 1.98x)', () => {
      expect(
        thresholdAdapter.resolve(7541, CONFIG, {
          direction: 'under',
          target: 5000,
        }),
      ).toEqual({ win: false, multiplier: 0 });
    });

    it('over 5000 → виграш, winCount 4999, множник 19803', () => {
      expect(
        thresholdAdapter.resolve(7541, CONFIG, {
          direction: 'over',
          target: 5000,
        }),
      ).toEqual({ win: true, multiplier: 19803 });
    });
  });

  describe('resolve', () => {
    it('under: виграш лише при result < target', () => {
      const params = { direction: 'under', target: 5000 } as const;
      expect(thresholdAdapter.resolve(4999, CONFIG, params)).toEqual({
        win: true,
        multiplier: 19800,
      });
      expect(thresholdAdapter.resolve(5000, CONFIG, params).win).toBe(false);
    });

    it('over: виграш лише при result > target', () => {
      const params = { direction: 'over', target: 5000 } as const;
      expect(thresholdAdapter.resolve(5001, CONFIG, params).win).toBe(true);
      expect(thresholdAdapter.resolve(5000, CONFIG, params).win).toBe(false);
    });

    it('множник на межах шансу: 1% → 99x, 98% → 1.0102x', () => {
      expect(
        thresholdAdapter.resolve(0, CONFIG, {
          direction: 'under',
          target: 100,
        }),
      ).toEqual({ win: true, multiplier: 990000 });
      expect(
        thresholdAdapter.resolve(0, CONFIG, {
          direction: 'under',
          target: 9800,
        }),
      ).toEqual({ win: true, multiplier: 10102 });
    });

    it('множник рахується від range конфігурації, а не від 10000', () => {
      const small: ThresholdConfig = {
        range: 100,
        margin: 100,
        minWinCount: 1,
        maxWinCount: 98,
      };
      // шанс 50 / 100 → чесні 2x, мінус 1% маржі → 1.98x
      expect(
        thresholdAdapter.resolve(10, small, { direction: 'under', target: 50 }),
      ).toEqual({ win: true, multiplier: 19800 });
      // over 50: виграють 51 … 99 → winCount 49 → floor(9900 × 100 / 49)
      expect(
        thresholdAdapter.resolve(99, small, { direction: 'over', target: 50 }),
      ).toEqual({ win: true, multiplier: 20204 });
    });

    it.each([-1, 10000, 0.5])('відхиляє result %p', (result) => {
      expect(() =>
        thresholdAdapter.resolve(result, CONFIG, {
          direction: 'under',
          target: 5000,
        }),
      ).toThrow(RangeError);
    });
  });

  describe('parseRollParams', () => {
    it('target має бути в 0 … range - 1 незалежно від меж шансу', () => {
      // межі шансу тут нічого не обмежують, тож спрацювати має саме перевірка target
      const loose: ThresholdConfig = {
        ...CONFIG,
        minWinCount: 0,
        maxWinCount: 10000,
      };
      expect(() =>
        thresholdAdapter.parseRollParams(loose, {
          direction: 'under',
          target: 10000,
        }),
      ).toThrow('target must be an integer from 0 to 9999');
    });

    it('повертає direction і target', () => {
      expect(
        thresholdAdapter.parseRollParams(CONFIG, {
          direction: 'over',
          target: 5000,
          drandRound: 5,
        }),
      ).toEqual({ direction: 'over', target: 5000 });
    });

    it.each([
      ['under 100 (winCount 100)', 'under', 100],
      ['under 9800 (winCount 9800)', 'under', 9800],
      ['over 9899 (winCount 100)', 'over', 9899],
      ['over 199 (winCount 9800)', 'over', 199],
    ])('приймає межі шансу: %s', (_name, direction, target) => {
      expect(
        thresholdAdapter.parseRollParams(CONFIG, { direction, target }),
      ).toEqual({ direction, target });
    });

    it.each([
      ['under 99 (winCount 99)', { direction: 'under', target: 99 }],
      ['under 9801 (winCount 9801)', { direction: 'under', target: 9801 }],
      ['over 9900 (winCount 99)', { direction: 'over', target: 9900 }],
      ['over 198 (winCount 9801)', { direction: 'over', target: 198 }],
    ])('відхиляє шанс поза межами: %s', (_name, rollParams) => {
      expect(() =>
        thresholdAdapter.parseRollParams(CONFIG, rollParams),
      ).toThrow(InvalidRollParamsError);
    });

    it.each([
      ['без direction', { target: 5000 }],
      ['direction = "down"', { direction: 'down', target: 5000 }],
      ['direction великими', { direction: 'UNDER', target: 5000 }],
      ['без target', { direction: 'under' }],
      ['target рядком', { direction: 'under', target: '5000' }],
      ['target = range', { direction: 'under', target: 10000 }],
      ['target дробовий', { direction: 'under', target: 50.5 }],
    ])('відхиляє: %s', (_name, rollParams) => {
      expect(() =>
        thresholdAdapter.parseRollParams(CONFIG, rollParams),
      ).toThrow(InvalidRollParamsError);
    });
  });

  describe('parseConfig', () => {
    it('приймає конфігурацію з 08 §6', () => {
      expect(
        thresholdAdapter.parseConfig({
          gameType: 'threshold',
          adapterVersion: 1,
          range: 10000,
          margin: 100,
          minWinCount: 100,
          maxWinCount: 9800,
        }),
      ).toEqual(CONFIG);
    });

    it('відхиляє конфігурацію без maxWinCount', () => {
      const withoutMax = { range: 10000, margin: 100, minWinCount: 100 };
      expect(() => thresholdAdapter.parseConfig(withoutMax)).toThrow(
        'maxWinCount must be an integer',
      );
    });

    it('приймає крайні значення', () => {
      expect(
        thresholdAdapter.parseConfig({
          range: 2,
          margin: 0,
          minWinCount: 1,
          maxWinCount: 1,
        }),
      ).toEqual({ range: 2, margin: 0, minWinCount: 1, maxWinCount: 1 });
    });

    it('range = 1 відхиляє саме правило range', () => {
      expect(() =>
        thresholdAdapter.parseConfig({
          range: 1,
          margin: 0,
          minWinCount: 1,
          maxWinCount: 1,
        }),
      ).toThrow('range must be an integer from 2 to 4294967296');
    });

    it.each([
      ['range = 1', { range: 1 }],
      ['range > 2^32', { range: 2 ** 32 + 1 }],
      ["від'ємна margin", { margin: -1 }],
      ['margin = 10000', { margin: 10000 }],
      ['minWinCount = 0', { minWinCount: 0 }],
      ['minWinCount > maxWinCount', { minWinCount: 9801 }],
      ['maxWinCount = range', { maxWinCount: 10000 }],
    ])('відхиляє: %s', (_name, patch) => {
      expect(() =>
        thresholdAdapter.parseConfig({ ...CONFIG, ...patch }),
      ).toThrow(InvalidConfigError);
    });
  });
});
