import { HmacInputError } from '../hmac-sha256/hmac-sha256';
import { NumberStream, readUint32BE } from './number-stream';

// Тестові вектори з 08 §9–10 (блоки 1 і 2 звірено з node:crypto)
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const CLIENT_SEED = 'player_ibghgibh_42x';

// nonce = 0, блок 0 = HMAC("player_ibghgibh_42x:0"), розрізаний на 8 чанків
const BLOCK_0 = [
  0xbd023faf, 0x8be07791, 0x61666e5e, 0xc798f6f8, 0x9999fdd4, 0x95ab504c,
  0x48d5ba18, 0x36cd1345,
];

// nonce = 0, блок 1 = HMAC("player_ibghgibh_42x:0:1")
const BLOCK_1 = [
  0x7c595050, 0x08e347d5, 0xf364ddb6, 0xb4a79581, 0xa4bd81d5, 0x2e21d077,
  0x1c3fc473, 0x54372ed9,
];

// nonce = 0, блок 2 = HMAC("player_ibghgibh_42x:0:2") – лише перший чанк
const BLOCK_2_FIRST = 0x0e44ca48;

function take(stream: NumberStream, count: number) {
  return Array.from({ length: count }, () => stream.next());
}

describe('readUint32BE', () => {
  it('читає 4 байти big-endian – старший байт першим', () => {
    expect(readUint32BE(Uint8Array.of(0xbd, 0x02, 0x3f, 0xaf), 0)).toBe(
      3_171_041_199,
    );
  });

  it("старший біт не робить число від'ємним", () => {
    expect(readUint32BE(Uint8Array.of(0xff, 0xff, 0xff, 0xff), 0)).toBe(
      2 ** 32 - 1,
    );
  });

  it('читає з позиції offset', () => {
    expect(readUint32BE(Uint8Array.of(9, 9, 9, 9, 0, 0, 1, 0), 4)).toBe(256);
  });

  it('правильно читає шматок (subarray) більшого буфера', () => {
    const bytes = Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0x12, 0x34, 0x56, 0x78);
    expect(readUint32BE(bytes.subarray(4), 0)).toBe(0x12345678);
  });

  it('кидає RangeError, якщо 4 байти виходять за межі', () => {
    expect(() => readUint32BE(new Uint8Array(32), 29)).toThrow(RangeError);
  });
});

describe('NumberStream', () => {
  it('перші 8 чисел – чанки блоку 0', () => {
    const values = take(new NumberStream(SERVER_SEED, CLIENT_SEED, 0), 8).map(
      (chunk) => chunk.value,
    );
    expect(values).toEqual(BLOCK_0);
  });

  it('збігається з таблицею Shuffle з 08 §10', () => {
    const values = take(new NumberStream(SERVER_SEED, CLIENT_SEED, 0), 3).map(
      (chunk) => chunk.value,
    );
    expect(values).toEqual([3_171_041_199, 2_346_743_697, 1_634_102_878]);
  });

  it.each([
    [0, 3_171_041_199],
    [2, 2_665_249_950],
    [3, 1_219_937_541],
  ])('nonce %i: перше число збігається з 08 §9', (nonce, expected) => {
    expect(new NumberStream(SERVER_SEED, CLIENT_SEED, nonce).next().value).toBe(
      expected,
    );
  });

  it('не little-endian (09 §8)', () => {
    const first = new NumberStream(SERVER_SEED, CLIENT_SEED, 0).next();
    expect(first.value).not.toBe(0xaf3f02bd);
  });

  it('після 8 чанків переходить до блоку 1 – "client_seed:nonce:1"', () => {
    const values = take(new NumberStream(SERVER_SEED, CLIENT_SEED, 0), 16).map(
      (chunk) => chunk.value,
    );
    expect(values).toEqual([...BLOCK_0, ...BLOCK_1]);
  });

  it('17-те число – перший чанк блоку 2', () => {
    const chunks = take(new NumberStream(SERVER_SEED, CLIENT_SEED, 0), 17);
    expect(chunks[16]).toEqual({ value: BLOCK_2_FIRST, round: 2, offset: 0 });
  });

  it('повідомляє round і offset кожного чанка', () => {
    const positions = take(
      new NumberStream(SERVER_SEED, CLIENT_SEED, 0),
      9,
    ).map(({ round, offset }) => [round, offset]);
    expect(positions).toEqual([
      [0, 0],
      [0, 4],
      [0, 8],
      [0, 12],
      [0, 16],
      [0, 20],
      [0, 24],
      [0, 28],
      [1, 0],
    ]);
  });

  it('детермінований: ті самі вхідні дані – та сама послідовність', () => {
    const first = take(new NumberStream(SERVER_SEED, CLIENT_SEED, 5), 20);
    const second = take(new NumberStream(SERVER_SEED, CLIENT_SEED, 5), 20);
    expect(first).toEqual(second);
  });

  it('перевіряє вхідні дані одразу в конструкторі', () => {
    expect(() => new NumberStream('bad', CLIENT_SEED, 0)).toThrow(
      HmacInputError,
    );
    expect(() => new NumberStream(SERVER_SEED, 'user:1', 0)).toThrow(
      HmacInputError,
    );
    expect(() => new NumberStream(SERVER_SEED, CLIENT_SEED, -1)).toThrow(
      HmacInputError,
    );
  });
});
