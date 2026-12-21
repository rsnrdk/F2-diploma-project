import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256Utf8 } from '../hashing/hashing';
import { HmacInputError, hmacSha256 } from './hmac-sha256';

// Тестові вектори з 09 §10 (повні значення HMAC звірено з node:crypto)
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

describe('hmacSha256', () => {
  describe('вектори з документації', () => {
    it.each([
      [0, 'bd023faf8be0779161666e5ec798f6f89999fdd495ab504c48d5ba1836cd1345'],
      [2, '9edc7c9e2c186af074612ee4c3e6c3ccb29a44dab2cfbc035a34619e0f1eb65a'],
      [3, '48b6c50514216bd2227cd0fbcccc5a37e34aaa6816335451e6e271c8076b5c79'],
    ])('nonce %i (09 §10)', (nonce, expected) => {
      expect(bytesToHex(hmacSha256(SERVER_SEED, CLIENT_SEED, nonce))).toBe(
        expected,
      );
    });

    it('server_seed_hash з 04 – SHA-256 від того самого рядка', () => {
      expect(bytesToHex(sha256Utf8(SERVER_SEED))).toBe(
        'a62c731548bd4fca755b5ccba74cb354e66b3a254f0f908b478e235eeb153637',
      );
    });
  });

  it('повертає 32 байти', () => {
    expect(hmacSha256(SERVER_SEED, CLIENT_SEED, 0)).toHaveLength(32);
  });

  it('ключ – UTF-8 байти hex-рядка, а не 32 сирі байти', () => {
    const withRawBytes = hmac(
      sha256,
      hexToBytes(SERVER_SEED),
      utf8ToBytes(`${CLIENT_SEED}:3`),
    );
    expect(hmacSha256(SERVER_SEED, CLIENT_SEED, 3)).not.toEqual(withRawBytes);
  });

  it('приймає межові значення', () => {
    expect(hmacSha256(SERVER_SEED, 'a', 0)).toHaveLength(32);
    expect(hmacSha256(SERVER_SEED, 'a'.repeat(64), 0)).toHaveLength(32);
    expect(
      hmacSha256(SERVER_SEED, CLIENT_SEED, Number.MAX_SAFE_INTEGER),
    ).toHaveLength(32);
  });

  describe('round – наступні блоки потоку (08 §10)', () => {
    it('round 0 – те саме, що виклик без round', () => {
      expect(hmacSha256(SERVER_SEED, CLIENT_SEED, 3, 0)).toEqual(
        hmacSha256(SERVER_SEED, CLIENT_SEED, 3),
      );
    });

    it('round 1 – повідомлення "client_seed:nonce:1"', () => {
      expect(bytesToHex(hmacSha256(SERVER_SEED, CLIENT_SEED, 0, 1))).toBe(
        '7c59505008e347d5f364ddb6b4a79581a4bd81d52e21d0771c3fc47354372ed9',
      );
    });

    it('приймає Number.MAX_SAFE_INTEGER', () => {
      expect(
        hmacSha256(SERVER_SEED, CLIENT_SEED, 0, Number.MAX_SAFE_INTEGER),
      ).toHaveLength(32);
    });

    it.each([-1, 1.5, NaN, Infinity, 2 ** 53])(
      'відхиляє round: %p',
      (round) => {
        expect(() => hmacSha256(SERVER_SEED, CLIENT_SEED, 0, round)).toThrow(
          HmacInputError,
        );
      },
    );
  });

  describe('відхиляє некоректні вхідні дані', () => {
    it.each([
      ['великі літери', SERVER_SEED.toUpperCase()],
      ['63 символи', SERVER_SEED.slice(1)],
      ['65 символів', `${SERVER_SEED}0`],
      ['не hex', 'g'.repeat(64)],
      ['перенос рядка в кінці', `${SERVER_SEED}\n`],
    ])('serverSeed: %s', (_name, serverSeed) => {
      expect(() => hmacSha256(serverSeed, CLIENT_SEED, 0)).toThrow(
        HmacInputError,
      );
    });

    it.each([
      ['порожній', ''],
      ['65 символів', 'a'.repeat(65)],
      ['з двокрапкою', 'user:1'],
      ['з пробілом', 'user 1'],
      ['не ASCII', 'користувач'],
    ])('clientSeed: %s', (_name, clientSeed) => {
      expect(() => hmacSha256(SERVER_SEED, clientSeed, 0)).toThrow(
        HmacInputError,
      );
    });

    it.each([-1, 1.5, NaN, Infinity, 2 ** 53])('nonce: %p', (nonce) => {
      expect(() => hmacSha256(SERVER_SEED, CLIENT_SEED, nonce)).toThrow(
        HmacInputError,
      );
    });

    it('не розкриває server_seed у повідомленні про помилку', () => {
      const badSeed = SERVER_SEED.toUpperCase();
      const call = () => hmacSha256(badSeed, CLIENT_SEED, 0);
      expect(call).toThrow(HmacInputError);
      expect(call).not.toThrow(badSeed);
    });
  });
});
