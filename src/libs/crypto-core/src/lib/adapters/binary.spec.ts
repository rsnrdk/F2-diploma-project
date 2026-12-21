import { NumberStream } from '../number-stream/number-stream';
import { InvalidConfigError, InvalidRollParamsError } from './adapter';
import { type BinaryConfig, binaryAdapter } from './binary';

// Тестові вектори з 08 §7 і §9
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

const CONFIG: BinaryConfig = { multiplier: 19800 };

function drawFor(nonce: number) {
  const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
  return binaryAdapter.draw(stream, CONFIG, { choice: 0 });
}

describe('binaryAdapter', () => {
  describe('draw', () => {
    it.each([
      [0, 1],
      [2, 0],
      [3, 1],
    ])('nonce %i → result %i (08 §9)', (nonce, expected) => {
      expect(drawFor(nonce)).toBe(expected);
    });
  });

  describe('resolve', () => {
    it('result == choice → виграш із множником конфігурації (08 §7)', () => {
      expect(binaryAdapter.resolve(1, CONFIG, { choice: 1 })).toEqual({
        win: true,
        multiplier: 19800,
      });
    });

    it('result != choice → програш, множник 0', () => {
      expect(binaryAdapter.resolve(1, CONFIG, { choice: 0 })).toEqual({
        win: false,
        multiplier: 0,
      });
    });

    it.each([-1, 2, 0.5])('відхиляє result %p', (result) => {
      expect(() =>
        binaryAdapter.resolve(result, CONFIG, { choice: 0 }),
      ).toThrow(RangeError);
    });
  });

  describe('parseRollParams', () => {
    it.each([0, 1])('приймає choice %i', (choice) => {
      expect(binaryAdapter.parseRollParams(CONFIG, { choice })).toEqual({
        choice,
      });
    });

    it('ігнорує додаткові поля інтегратора (08 §3)', () => {
      expect(
        binaryAdapter.parseRollParams(CONFIG, { choice: 1, drandRound: 5 }),
      ).toEqual({ choice: 1 });
    });

    it.each([
      ['без choice', {}],
      ['choice = 2', { choice: 2 }],
      ['choice = -1', { choice: -1 }],
      ['choice рядком', { choice: '1' }],
    ])('відхиляє: %s', (_name, rollParams) => {
      expect(() => binaryAdapter.parseRollParams(CONFIG, rollParams)).toThrow(
        InvalidRollParamsError,
      );
    });
  });

  describe('parseConfig', () => {
    it('приймає multiplier від 1 до чесних 2x', () => {
      expect(binaryAdapter.parseConfig({ multiplier: 19800 })).toEqual(CONFIG);
      expect(binaryAdapter.parseConfig({ multiplier: 20000 })).toEqual({
        multiplier: 20000,
      });
    });

    it.each([
      ['без multiplier', {}],
      ['0', { multiplier: 0 }],
      ['більше 2x', { multiplier: 20001 }],
      ['дробовий', { multiplier: 1.98 }],
    ])('відхиляє: %s', (_name, raw) => {
      expect(() => binaryAdapter.parseConfig(raw)).toThrow(InvalidConfigError);
    });
  });
});
