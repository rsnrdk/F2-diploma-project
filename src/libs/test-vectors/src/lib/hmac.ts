/** server_seed з усіх прикладів документації: 64 hex-символи в нижньому регістрі (01, крок 1) */
export const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';

/** SHA256 від UTF-8 байтів SERVER_SEED – комітмент із generate() (04, крок 2) */
export const SERVER_SEED_HASH =
  'a62c731548bd4fca755b5ccba74cb354e66b3a254f0f908b478e235eeb153637';

/** client_seed з усіх прикладів (01, крок 6; 09 §10) */
export const CLIENT_SEED = 'player_ibghgibh_42x';

/** uniform(range) → value (09 §10) */
export interface UniformVector {
  readonly range: number;
  readonly value: number;
}

/** Один рядок таблиці 09 §10 */
export interface NonceVector {
  readonly nonce: number;
  /**
   * HMAC-SHA256(SERVER_SEED, "CLIENT_SEED:nonce") – блок 0, 64 hex-символи.
   * У 09 §10 показано лише початок і кінець; повне значення – з node:crypto
   */
  readonly hmac: string;
  /** Перші 4 байти блоку як uint32 big-endian */
  readonly firstChunk: number;
  /** В усіх прикладах прийнято перший чанк (round 0, offset 0) */
  readonly values: readonly UniformVector[];
}

/** 09 §10 (те саме для nonce 3 – 01, крок 6 і 05, кроки 5–6) */
export const NONCE_VECTORS: readonly NonceVector[] = [
  {
    nonce: 0,
    hmac: 'bd023faf8be0779161666e5ec798f6f89999fdd495ab504c48d5ba1836cd1345',
    firstChunk: 3_171_041_199,
    values: [
      { range: 2, value: 1 },
      { range: 37, value: 7 },
      { range: 10_000, value: 1199 },
    ],
  },
  {
    nonce: 2,
    hmac: '9edc7c9e2c186af074612ee4c3e6c3ccb29a44dab2cfbc035a34619e0f1eb65a',
    firstChunk: 2_665_249_950,
    values: [
      { range: 2, value: 0 },
      { range: 37, value: 16 },
      { range: 10_000, value: 9950 },
    ],
  },
  {
    nonce: 3,
    hmac: '48b6c50514216bd2227cd0fbcccc5a37e34aaa6816335451e6e271c8076b5c79',
    firstChunk: 1_219_937_541,
    values: [
      { range: 2, value: 1 },
      { range: 37, value: 33 },
      { range: 10_000, value: 7541 },
    ],
  },
];

/** Перші чанки потоку чисел однієї операції */
export interface StreamVector {
  readonly nonce: number;
  /** uint32 підряд: offset 0, 4, 8, … блоку 0 */
  readonly chunks: readonly number[];
}

/** 08 §10: блок 0 для nonce 0 = bd023faf 8be07791 61666e5e … */
export const STREAM_VECTOR: StreamVector = {
  nonce: 0,
  chunks: [3_171_041_199, 2_346_743_697, 1_634_102_878],
};
