import { NumberStream } from '../number-stream/number-stream';
import { uniform } from './rejection-sampling';

// Тестові вектори з 08 §10 і 09 §10 (випадки з відкиданням звірено з node:crypto)
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

// Найгірший випадок з 09 §7: maxValid = 2^31 + 1, відкидається майже половина чанків
const WORST_RANGE = 2 ** 31 + 1;

function streamFor(nonce: number) {
  return new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
}

describe('uniform', () => {
  describe('вектори з документації', () => {
    it.each([
      [0, 2, 1],
      [0, 37, 7],
      [0, 10000, 1199],
      [2, 2, 0],
      [2, 37, 16],
      [2, 10000, 9950],
      [3, 2, 1],
      [3, 37, 33],
      [3, 10000, 7541],
    ])('nonce %i, RANGE %i → %i (09 §10)', (nonce, range, expected) => {
      expect(uniform(streamFor(nonce), range)).toEqual({
        value: expected,
        round: 0,
        offset: 0,
      });
    });

    it('Shuffle N = 10, K = 3: кілька чисел з одного потоку (08 §10)', () => {
      const stream = streamFor(0);
      const values = [10, 9, 8].map((range) => uniform(stream, range).value);
      expect(values).toEqual([9, 6, 6]);
    });
  });

  describe('відкидання (rejection)', () => {
    it('відкидає чанки >= maxValid і бере наступний', () => {
      // блок 0: bd023faf і 8be07791 >= 2^31 + 1 – відкинуто, 61666e5e – прийнято
      expect(uniform(streamFor(0), WORST_RANGE)).toEqual({
        value: 1_634_102_878,
        round: 0,
        offset: 8,
      });
    });

    it('чанк, рівний maxValid, теж відкидається', () => {
      // Для range > 2^31 maxValid = range. Беремо range = перший чанк nonce 0,
      // тож він рівно на межі й має бути відкинутий
      const range = 0xbd023faf;
      expect(uniform(streamFor(0), range)).toEqual({
        value: 0x8be07791,
        round: 0,
        offset: 4,
      });
    });

    it('відкинуті чанки витрачаються: наступне число йде далі по потоку', () => {
      const stream = streamFor(0);
      const results = [1, 2, 3, 4].map(() => uniform(stream, WORST_RANGE));
      expect(results).toEqual([
        { value: 1_634_102_878, round: 0, offset: 8 },
        { value: 1_221_966_360, round: 0, offset: 24 }, // 12, 16, 20 відкинуто
        { value: 919_409_477, round: 0, offset: 28 },
        { value: 2_086_228_048, round: 1, offset: 0 }, // перший чанк блоку 1
      ]);
    });

    it('якщо відкинуто всі 8 чанків, переходить до блоку 1 (09 §6)', () => {
      // nonce 322: усі 8 чанків блоку 0 >= 2^31 + 1
      expect(uniform(streamFor(322), WORST_RANGE)).toEqual({
        value: 952_073_925,
        round: 1,
        offset: 0,
      });
      // nonce 417: відкинуто блок 0 і ще перший чанк блоку 1
      expect(uniform(streamFor(417), WORST_RANGE)).toEqual({
        value: 180_684_942,
        round: 1,
        offset: 4,
      });
    });
  });

  describe('межі range', () => {
    it('range = 1 повертає 0, але чанк однаково витрачається', () => {
      const stream = streamFor(0);
      expect(uniform(stream, 1)).toEqual({ value: 0, round: 0, offset: 0 });
      expect(uniform(stream, 1)).toEqual({ value: 0, round: 0, offset: 4 });
    });

    it('range = 2^32 повертає сам чанк без відкидання', () => {
      expect(uniform(streamFor(0), 2 ** 32).value).toBe(3_171_041_199);
    });

    it.each([0, -1, 1.5, NaN, Infinity, 2 ** 32 + 1])(
      'відхиляє range %p',
      (range) => {
        expect(() => uniform(streamFor(0), range)).toThrow(RangeError);
      },
    );

    it('некоректний range не витрачає чанк', () => {
      const stream = streamFor(0);
      expect(() => uniform(stream, 0)).toThrow(RangeError);
      expect(uniform(stream, 10000)).toEqual({
        value: 1199,
        round: 0,
        offset: 0,
      });
    });
  });
});
