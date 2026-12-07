import { assertResult, integerParam, InvalidRollParamsError } from './adapter';

describe('integerParam', () => {
  it('повертає ціле число в межах, включно з краями', () => {
    expect(integerParam({ target: 0 }, 'target', 0, 9999)).toBe(0);
    expect(integerParam({ target: 9999 }, 'target', 0, 9999)).toBe(9999);
  });

  it.each([
    ['відсутнє поле', {}],
    ['рядок', { target: '5000' }],
    ['дробове', { target: 50.5 }],
    ['менше за min', { target: -1 }],
    ['більше за max', { target: 10000 }],
    ['масив', { target: [5000] }],
    ['null', { target: null }],
  ])('відхиляє: %s', (_name, rollParams) => {
    expect(() => integerParam(rollParams, 'target', 0, 9999)).toThrow(
      InvalidRollParamsError,
    );
  });

  it('у повідомленні – назва поля і межі', () => {
    expect(() => integerParam({}, 'target', 0, 9999)).toThrow(
      'target must be an integer from 0 to 9999',
    );
  });
});

describe('assertResult', () => {
  it('приймає 0 … range - 1', () => {
    expect(() => assertResult(0, 37)).not.toThrow();
    expect(() => assertResult(36, 37)).not.toThrow();
  });

  it.each([-1, 37, 1.5, NaN])('відхиляє %p', (result) => {
    expect(() => assertResult(result, 37)).toThrow(RangeError);
  });
});
