import {
  CanonicalJsonError,
  canonicalJson,
  type JsonValue,
} from './canonical-json';

// Число з бітів IEEE 754 (16 hex-символів), як у таблиці RFC 8785, додаток B
function fromIeee754(bits: string): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt(`0x${bits}`));
  return view.getFloat64(0);
}

describe('canonicalJson (RFC 8785)', () => {
  describe('структура', () => {
    it('сортує ключі й не додає пробілів', () => {
      expect(canonicalJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    });

    it('сортує ключі вкладених об’єктів, але не змінює порядок масиву', () => {
      expect(
        canonicalJson({ z: [3, 1, { y: 1, x: 2 }], a: { d: null, c: true } }),
      ).toBe('{"a":{"c":true,"d":null},"z":[3,1,{"x":2,"y":1}]}');
    });

    it('не залежить від порядку, в якому зібрано об’єкт', () => {
      const first = { serverSeedHash: 'a62c', nonce: 3, result: 7541 };
      const second = { result: 7541, nonce: 3, serverSeedHash: 'a62c' };
      expect(canonicalJson(first)).toBe(canonicalJson(second));
    });

    it('сортує ключі-числа як рядки', () => {
      // Object.keys повернув би '2', '10', 'b', 'a'
      expect(canonicalJson({ b: 1, a: 2, 10: 3, 2: 4 })).toBe(
        '{"10":3,"2":4,"a":2,"b":1}',
      );
    });

    it('порожні об’єкт і масив', () => {
      expect(canonicalJson({})).toBe('{}');
      expect(canonicalJson([])).toBe('[]');
    });

    it('приймає об’єкт без прототипу', () => {
      const dict = Object.create(null) as Record<string, JsonValue>;
      dict['b'] = 1;
      dict['a'] = 2;
      expect(canonicalJson(dict)).toBe('{"a":2,"b":1}');
    });

    it('сортує за кодовими одиницями UTF-16 (RFC 8785 §3.2.3)', () => {
      const input = {
        '\u20ac': 'Euro Sign',
        '\r': 'Carriage Return',
        '\ufb33': 'Hebrew Letter Dalet With Dagesh',
        '1': 'One',
        '\ud83d\ude00': 'Emoji: Grinning Face',
        '\u0080': 'Control',
        '\u00f6': 'Latin Small Letter O With Diaeresis',
      };
      // значення стоять після двокрапки – дістаємо їх по порядку
      const order = [...canonicalJson(input).matchAll(/:"([^"]+)"/g)].map(
        (match) => match[1],
      );
      // емодзі (U+1F600) стоїть ПЕРЕД U+FB33: в UTF-16 воно починається з 0xD83D
      expect(order).toEqual([
        'Carriage Return',
        'One',
        'Control',
        'Latin Small Letter O With Diaeresis',
        'Euro Sign',
        'Emoji: Grinning Face',
        'Hebrew Letter Dalet With Dagesh',
      ]);
    });

    it('повний приклад RFC 8785 §3.2.2–3.2.3', () => {
      // String.raw – щоб не подвоювати кожен бекслеш
      const input = JSON.parse(
        String.raw`{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/","literals":[null,true,false]}`,
      ) as JsonValue;
      expect(canonicalJson(input)).toBe(
        String.raw`{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}`,
      );
    });
  });

  describe('рядки', () => {
    it('екранує лапки, бекслеш і керівні символи', () => {
      expect(canonicalJson('a"b\\c\n\t\u000f')).toBe(
        String.raw`"a\"b\\c\n\t\u000f"`,
      );
    });

    it('не екранує символи поза ASCII', () => {
      expect(canonicalJson('Привіт €')).toBe('"Привіт €"');
    });

    it('приймає правильну сурогатну пару (емодзі)', () => {
      expect(canonicalJson('\ud83d\ude00')).toBe('"\ud83d\ude00"');
    });
  });

  describe('числа', () => {
    it('записує однакові числа однаково: 0.50 → 0.5, 12.00 → 12', () => {
      // різниця між 0.50 і 0.5 зникає вже в JSON.parse – обидва стають числом 0.5
      const input = JSON.parse('[0.50, 12.00, 1E3, -0]') as JsonValue;
      expect(canonicalJson(input)).toBe('[0.5,12,1000,0]');
    });

    it.each([
      ['0000000000000000', '0'],
      ['8000000000000000', '0'],
      ['0000000000000001', '5e-324'],
      ['8000000000000001', '-5e-324'],
      ['7fefffffffffffff', '1.7976931348623157e+308'],
      ['ffefffffffffffff', '-1.7976931348623157e+308'],
      ['4340000000000000', '9007199254740992'],
      ['c340000000000000', '-9007199254740992'],
      ['4430000000000000', '295147905179352830000'],
      ['44b52d02c7e14af5', '9.999999999999997e+22'],
      ['44b52d02c7e14af6', '1e+23'],
      ['44b52d02c7e14af7', '1.0000000000000001e+23'],
      ['444b1ae4d6e2ef4e', '999999999999999700000'],
      ['444b1ae4d6e2ef4f', '999999999999999900000'],
      ['444b1ae4d6e2ef50', '1e+21'],
      ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
      ['3eb0c6f7a0b5ed8d', '0.000001'],
      ['41b3de4355555553', '333333333.3333332'],
      ['41b3de4355555554', '333333333.33333325'],
      ['41b3de4355555555', '333333333.3333333'],
      ['41b3de4355555556', '333333333.3333334'],
      ['41b3de4355555557', '333333333.33333343'],
      ['becbf647612f3696', '-0.0000033333333333333333'],
      ['43143ff3c1cb0959', '1424953923781206.2'],
    ])('IEEE 754 %s → %s (RFC 8785, додаток B)', (bits, expected) => {
      expect(canonicalJson(fromIeee754(bits))).toBe(expected);
    });
  });

  describe('відхиляє те, чого немає в JSON', () => {
    class Point {
      x = 1;
    }

    it.each([
      ['NaN', NaN],
      ['NaN з додатка B', fromIeee754('7fffffffffffffff')],
      ['Infinity', Infinity],
      ['-Infinity', -Infinity],
      ['undefined', undefined],
      ['undefined в об’єкті', { a: undefined }],
      ['undefined у масиві', [1, undefined]],
      ['масив із «діркою»', new Array<JsonValue>(2)],
      ['BigInt', 10n],
      ['Symbol', Symbol('x')],
      ['функцію', () => 1],
      ['Date', new Date(0)],
      ['Map', new Map([['a', 1]])],
      ['екземпляр класу', new Point()],
      ['самотній сурогат у значенні', 'a\ud800'],
      ['самотній сурогат у ключі', { '\udc00': 1 }],
    ])('%s', (_name, value) => {
      expect(() => canonicalJson(value as JsonValue)).toThrow(
        CanonicalJsonError,
      );
    });

    it('у повідомленні вказує шлях до значення', () => {
      expect(() => canonicalJson({ a: [1, { b: NaN }] })).toThrow('$.a[1].b');
    });
  });
});
