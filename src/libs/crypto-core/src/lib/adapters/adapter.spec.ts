import {
  assertResult,
  integerConfig,
  integerParam,
  InvalidConfigError,
  InvalidRollParamsError,
  type JsonObject,
  numberConfig,
  objectArrayConfig,
  stringConfig,
} from './adapter';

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

describe('помічники для конфігурацій', () => {
  it('integerConfig кидає InvalidConfigError', () => {
    expect(integerConfig({ range: 37 }, 'range', 2, 100)).toBe(37);
    expect(() => integerConfig({ range: 1 }, 'range', 2, 100)).toThrow(
      InvalidConfigError,
    );
  });

  it('stringConfig: непорожній рядок', () => {
    expect(stringConfig({ name: 'Ноутбук' }, 'name')).toBe('Ноутбук');
    const invalid: JsonObject[] = [{}, { name: '' }, { name: 1 }];
    for (const raw of invalid) {
      expect(() => stringConfig(raw, 'name')).toThrow(
        'name must be a non-empty string',
      );
    }
  });

  it('numberConfig: скінченне число не менше за min', () => {
    expect(numberConfig({ value: 0 }, 'value', 0)).toBe(0);
    expect(numberConfig({ value: 0.5 }, 'value', 0)).toBe(0.5);
    const invalid: JsonObject[] = [
      {},
      { value: -0.01 },
      { value: '1' },
      { value: [1] },
      { value: Infinity },
      { value: NaN },
    ];
    for (const raw of invalid) {
      expect(() => numberConfig(raw, 'value', 0)).toThrow(
        'value must be a finite number >= 0',
      );
    }
  });

  it('objectArrayConfig: масив об’єктів у межах довжини', () => {
    expect(objectArrayConfig({ items: [{ a: 1 }] }, 'items', 1, 2)).toEqual([
      { a: 1 },
    ]);
    const invalid: JsonObject[] = [
      {},
      { items: {} },
      { items: [] },
      { items: [{}, {}, {}] },
    ];
    for (const raw of invalid) {
      expect(() => objectArrayConfig(raw, 'items', 1, 2)).toThrow(
        'items must be an array of 1 to 2 objects',
      );
    }
    for (const bad of [1, 'a', null, [1]]) {
      expect(() => objectArrayConfig({ items: [bad] }, 'items', 1, 2)).toThrow(
        'items[0] must be an object',
      );
    }
  });
});
