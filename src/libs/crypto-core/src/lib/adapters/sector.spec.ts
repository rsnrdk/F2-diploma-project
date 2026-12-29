import { NumberStream } from '../number-stream/number-stream';
import {
  InvalidConfigError,
  InvalidRollParamsError,
  type JsonObject,
} from './adapter';
import { type SectorConfig, sectorAdapter } from './sector';

// Тестові вектори з 08 §8 і §9
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

const CONFIG: SectorConfig = {
  sectors: 37,
  payoutBase: 36,
  allowedSelectionSizes: [1, 2, 3, 4, 6, 12, 18],
};

// [from, from + 1, …, to]
function sectorsRange(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function drawFor(nonce: number) {
  const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
  return sectorAdapter.draw(stream, CONFIG, { selection: [0] });
}

describe('sectorAdapter', () => {
  describe('draw', () => {
    it.each([
      [0, 7],
      [2, 16],
      [3, 33],
    ])('nonce %i → result %i (08 §9)', (nonce, expected) => {
      expect(drawFor(nonce)).toBe(expected);
    });
  });

  it('draw бере діапазон із config.sectors', () => {
    // той самий чанк 3 171 041 199, але 10 секторів → 9
    const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, 0);
    expect(
      sectorAdapter.draw(
        stream,
        { ...CONFIG, sectors: 10 },
        { selection: [0] },
      ),
    ).toBe(9);
  });

  describe('resolve: приклади з 08 §8', () => {
    it.each([
      ['[7]', 7, [7], { win: true, multiplier: 360000 }],
      ['[1 … 18]', 7, sectorsRange(1, 18), { win: true, multiplier: 20000 }],
      ['[1 … 18]', 33, sectorsRange(1, 18), { win: false, multiplier: 0 }],
      ['[25 … 36]', 33, sectorsRange(25, 36), { win: true, multiplier: 30000 }],
    ])('selection %s, result %i', (_name, result, selection, expected) => {
      expect(sectorAdapter.resolve(result, CONFIG, { selection })).toEqual(
        expected,
      );
    });
  });

  describe('resolve', () => {
    it('множник округлюється вниз', () => {
      const config: SectorConfig = { ...CONFIG, allowedSelectionSizes: [7] };
      // 36 × 10000 / 7 = 51428.57…
      expect(
        sectorAdapter.resolve(3, config, { selection: sectorsRange(0, 6) }),
      ).toEqual({ win: true, multiplier: 51428 });
    });

    it.each([-1, 37, 0.5])('відхиляє result %p', (result) => {
      expect(() =>
        sectorAdapter.resolve(result, CONFIG, { selection: [7] }),
      ).toThrow(RangeError);
    });
  });

  describe('parseRollParams', () => {
    it.each([
      ['крайні сектори 0 і 36', [0, 36]],
      ['один сектор', [7]],
      ['18 секторів', sectorsRange(1, 18)],
    ])('приймає: %s', (_name, selection) => {
      expect(sectorAdapter.parseRollParams(CONFIG, { selection })).toEqual({
        selection,
      });
    });

    it('ігнорує додаткові поля інтегратора (08 §3)', () => {
      expect(
        sectorAdapter.parseRollParams(CONFIG, {
          selection: [7],
          drandRound: 5,
        }),
      ).toEqual({ selection: [7] });
    });

    it.each([
      ['без selection', {}],
      ['число замість масиву', { selection: 7 }],
      ['рядок замість масиву', { selection: '7' }],
      ['порожній масив', { selection: [] }],
      ['недозволений розмір 5', { selection: [1, 2, 3, 4, 5] }],
      ['повтор', { selection: [7, 7] }],
      ['не за зростанням', { selection: [8, 7] }],
      ['сектор 37 поза межами', { selection: [36, 37] }],
      ["від'ємний сектор", { selection: [-1] }],
      ['дробовий сектор', { selection: [1.5] }],
      ['сектор рядком', { selection: ['7'] }],
    ])('відхиляє: %s', (_name, rollParams) => {
      expect(() => sectorAdapter.parseRollParams(CONFIG, rollParams)).toThrow(
        InvalidRollParamsError,
      );
    });
  });

  describe('parseConfig', () => {
    it('приймає конфігурацію з 08 §8', () => {
      expect(
        sectorAdapter.parseConfig({
          gameType: 'sector',
          adapterVersion: 1,
          sectors: 37,
          payoutBase: 36,
          allowedSelectionSizes: [1, 2, 3, 4, 6, 12, 18],
        }),
      ).toEqual(CONFIG);
    });

    it('приймає крайні значення', () => {
      expect(
        sectorAdapter.parseConfig({
          sectors: 2,
          payoutBase: 2,
          allowedSelectionSizes: [1],
        }),
      ).toEqual({ sectors: 2, payoutBase: 2, allowedSelectionSizes: [1] });
    });

    it('sectors = 1 відхиляє саме правило sectors', () => {
      expect(() =>
        sectorAdapter.parseConfig({
          sectors: 1,
          payoutBase: 1,
          allowedSelectionSizes: [1],
        }),
      ).toThrow('sectors must be an integer from 2 to 4294967296');
    });

    it.each([
      ['sectors = 1', { sectors: 1 }],
      ['payoutBase = 0', { payoutBase: 0 }],
      ['payoutBase > sectors', { payoutBase: 38 }],
      ['порожні allowedSelectionSizes', { allowedSelectionSizes: [] }],
      ['allowedSelectionSizes не масив', { allowedSelectionSizes: 1 }],
      [
        '1001 розмір',
        {
          sectors: 5000,
          allowedSelectionSizes: Array.from({ length: 1001 }, (_, i) => i + 1),
        },
      ],
      ['розмір 0', { allowedSelectionSizes: [0, 1] }],
      ['розмір = sectors', { allowedSelectionSizes: [1, 37] }],
      ['розміри не за зростанням', { allowedSelectionSizes: [2, 1] }],
      ['повтор розміру', { allowedSelectionSizes: [1, 1] }],
      ['дробовий розмір', { allowedSelectionSizes: [1.5] }],
      ['розмір рядком', { allowedSelectionSizes: ['1'] }],
    ])('відхиляє: %s', (_name, patch) => {
      const raw: JsonObject = {
        sectors: 37,
        payoutBase: 36,
        allowedSelectionSizes: [1, 2, 3, 4, 6, 12, 18],
        ...patch,
      };
      expect(() => sectorAdapter.parseConfig(raw)).toThrow(InvalidConfigError);
    });
  });
});
