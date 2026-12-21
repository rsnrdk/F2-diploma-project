import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { JsonValue } from '../canonical-json/canonical-json';
import { canonicalHash, canonicalHashHex, sha256Utf8 } from './hashing';

// Без Buffer і node:crypto: ті самі тести мають пройти й у браузері

describe('sha256Utf8', () => {
  it('стандартний вектор FIPS 180-2: "abc"', () => {
    expect(bytesToHex(sha256Utf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('хешує байти UTF-8: "€" – це e2 82 ac', () => {
    expect(sha256Utf8('€')).toEqual(sha256(new Uint8Array([0xe2, 0x82, 0xac])));
  });
});

describe('canonicalHash', () => {
  // Той самий приклад, що в canonical-json.spec.ts (RFC 8785 §3.2.2)
  const rfcExample = JSON.parse(
    String.raw`{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/","literals":[null,true,false]}`,
  ) as JsonValue;

  it('повертає 32 сирі байти', () => {
    expect(canonicalHash(rfcExample)).toHaveLength(32);
  });

  it('збігається з SHA-256 від байтів, наведених у RFC 8785 §3.2.4', () => {
    expect(canonicalHashHex(rfcExample)).toBe(
      '2d5e01a318d0f0879ab568c4be289c8b1f64ef8921a53c6277d5e069978baacb',
    );
  });

  it('hex – 64 символи в нижньому регістрі', () => {
    expect(canonicalHashHex({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('не залежить від порядку ключів', () => {
    expect(canonicalHashHex({ nonce: 3, result: 7541 })).toBe(
      canonicalHashHex({ result: 7541, nonce: 3 }),
    );
  });

  it('змінюється, якщо змінити хоч одне значення', () => {
    expect(canonicalHashHex({ nonce: 3, result: 7541 })).not.toBe(
      canonicalHashHex({ nonce: 3, result: 9200 }),
    );
  });
});
