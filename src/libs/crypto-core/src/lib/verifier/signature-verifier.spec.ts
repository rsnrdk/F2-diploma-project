import { ed25519 } from '@noble/curves/ed25519.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { canonicalHash } from '../hashing/hashing';
import {
  decodeBase64,
  decodeHex,
  verifyHash,
  verifySignedObject,
} from './signature-verifier';

// RFC 8032 §7.1, TEST 1: підпис порожнього повідомлення
const RFC_SECRET = hexToBytes(
  '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
);
const RFC_PUBLIC = hexToBytes(
  'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
);
const RFC_SIGNATURE = hexToBytes(
  'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065' +
    '224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
);

const secret = new Uint8Array(32).fill(1);
const publicKey = ed25519.getPublicKey(secret);
const hash = new Uint8Array(32).fill(7);
const signature = ed25519.sign(hash, secret);

function flipBit(bytes: Uint8Array, index: number): Uint8Array {
  const copy = bytes.slice();
  copy[index] = (copy[index] ?? 0) ^ 1;
  return copy;
}

const notBytes = null as unknown as Uint8Array;

describe('RFC 8032, TEST 1', () => {
  it('бібліотека дає еталонні ключ і підпис', () => {
    expect(ed25519.getPublicKey(RFC_SECRET)).toEqual(RFC_PUBLIC);
    expect(ed25519.sign(new Uint8Array(0), RFC_SECRET)).toEqual(RFC_SIGNATURE);
  });
});

describe('verifyHash', () => {
  it('чесний підпис → true', () => {
    expect(verifyHash(publicKey, hash, signature)).toBe(true);
  });

  it.each([0, 31])('змінений біт хешу [%i] → false', (index) => {
    expect(verifyHash(publicKey, flipBit(hash, index), signature)).toBe(false);
  });

  it.each([0, 32, 63])('змінений біт підпису [%i] → false', (index) => {
    expect(verifyHash(publicKey, hash, flipBit(signature, index))).toBe(false);
  });

  it('чужий ключ → false', () => {
    const otherKey = ed25519.getPublicKey(new Uint8Array(32).fill(2));
    expect(verifyHash(otherKey, hash, signature)).toBe(false);
  });

  it('порожнє повідомлення з валідним підписом RFC → false', () => {
    const empty = new Uint8Array(0);
    expect(ed25519.verify(RFC_SIGNATURE, empty, RFC_PUBLIC)).toBe(true);
    expect(verifyHash(RFC_PUBLIC, empty, RFC_SIGNATURE)).toBe(false);
  });

  it.each([31, 33])('хеш %i байтів з валідним підписом → false', (length) => {
    const message = new Uint8Array(length).fill(7);
    const messageSignature = ed25519.sign(message, secret);
    expect(ed25519.verify(messageSignature, message, publicKey)).toBe(true);
    expect(verifyHash(publicKey, message, messageSignature)).toBe(false);
  });

  it.each([31, 33])('ключ %i байтів → false', (length) => {
    const key = new Uint8Array(length);
    key.set(publicKey.subarray(0, length));
    expect(verifyHash(key, hash, signature)).toBe(false);
  });

  it.each([63, 65])('підпис %i байтів → false', (length) => {
    const sig = new Uint8Array(length);
    sig.set(signature.subarray(0, length));
    expect(verifyHash(publicKey, hash, sig)).toBe(false);
  });

  it('S ≥ L → false', () => {
    const sig = signature.slice();
    sig[63] = (sig[63] ?? 0) | 0xf0;
    expect(verifyHash(publicKey, hash, sig)).toBe(false);
  });

  it('ключ не є точкою кривої → false', () => {
    expect(verifyHash(new Uint8Array(32).fill(0xff), hash, signature)).toBe(
      false,
    );
  });

  it('нульова точка: ZIP-215 приймає будь-яке повідомлення, strict – ні', () => {
    // A = R = нейтральна точка кривої, S = 0: S·B == R + k·A для будь-якого k
    const identity = hexToBytes('01' + '00'.repeat(31));
    const forged = new Uint8Array(64);
    forged.set(identity);
    expect(ed25519.verify(forged, hash, identity, { zip215: true })).toBe(true);
    expect(verifyHash(identity, hash, forged)).toBe(false);
  });

  it('не Uint8Array → false, а не throw', () => {
    expect(verifyHash(notBytes, hash, signature)).toBe(false);
    expect(verifyHash(publicKey, notBytes, signature)).toBe(false);
    expect(verifyHash(publicKey, hash, notBytes)).toBe(false);
  });
});

describe('verifySignedObject', () => {
  const payload = { playId: 'play_1', nonce: 3, result: 7541 };
  const payloadSignature = ed25519.sign(canonicalHash(payload), secret);

  it('чесний payload → true', () => {
    expect(verifySignedObject(publicKey, payload, payloadSignature)).toBe(true);
  });

  it('інший порядок ключів → true (канонізація)', () => {
    const reordered = { result: 7541, nonce: 3, playId: 'play_1' };
    expect(verifySignedObject(publicKey, reordered, payloadSignature)).toBe(
      true,
    );
  });

  it('змінене поле → false', () => {
    const tampered = { ...payload, result: 9200 };
    expect(verifySignedObject(publicKey, tampered, payloadSignature)).toBe(
      false,
    );
  });

  it('самотній сурогат → false, а не throw', () => {
    expect(verifySignedObject(publicKey, { a: '\ud800' }, signature)).toBe(
      false,
    );
  });
});

describe('decodeHex', () => {
  it('hex → байти', () => {
    expect(decodeHex('ab01')).toEqual(new Uint8Array([0xab, 0x01]));
    expect(decodeHex('AB')).toEqual(new Uint8Array([0xab]));
  });

  it.each(['abc', 'zz', '0xab'])('%s → null', (text) => {
    expect(decodeHex(text)).toBeNull();
  });
});

describe('decodeBase64', () => {
  it('base64 → байти', () => {
    expect(decodeBase64('AQI=')).toEqual(new Uint8Array([1, 2]));
  });

  it.each(['!!!!', 'AQI', 'vault:v1:AQI='])('%s → null', (text) => {
    expect(decodeBase64(text)).toBeNull();
  });
});
