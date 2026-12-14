import { type Json, type JsonRecord } from './json';
import { PRIZE_TABLE } from './prize-table';

/**
 * Одна операція: конфігурація, nonce і rollParams → result → outcome (05, кроки 5–7).
 * server_seed і client_seed – SERVER_SEED і CLIENT_SEED
 */
export interface AdapterVector<
  Params extends JsonRecord = JsonRecord,
  Result extends Json = Json,
  Outcome extends JsonRecord = JsonRecord,
> {
  /** Звідки приклад і що в ньому відбувається */
  readonly name: string;
  readonly config: JsonRecord;
  readonly nonce: number;
  readonly rollParams: Params;
  /** Число з потоку; у Shuffle (форма 3) – масив чисел */
  readonly result: Result;
  readonly outcome: Outcome;
}

/** Номери секторів from … to за зростанням – для selection */
function sectors(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** 08 §6 */
export const THRESHOLD_CONFIG: JsonRecord = {
  gameType: 'threshold',
  adapterVersion: 1,
  range: 10_000,
  margin: 100,
  minWinCount: 100,
  maxWinCount: 9800,
};

/** 08 §7 */
export const BINARY_CONFIG: JsonRecord = {
  gameType: 'binary',
  adapterVersion: 1,
  multiplier: 19_800,
};

/** 08 §8 */
export const SECTOR_CONFIG: JsonRecord = {
  gameType: 'sector',
  adapterVersion: 1,
  sectors: 37,
  payoutBase: 36,
  allowedSelectionSizes: [1, 2, 3, 4, 6, 12, 18],
};

/** 08 §10 */
export const SHUFFLE_CONFIG: JsonRecord = {
  gameType: 'shuffle',
  adapterVersion: 1,
  prizes: [
    { rank: 1, prizeId: 'laptop', name: 'Ноутбук' },
    { rank: 2, prizeId: 'phone', name: 'Телефон' },
    { rank: 3, prizeId: 'headset', name: 'Навушники' },
  ],
};

/** Shuffle окремо: його перераховує ще й самоперевірка векторів */
export type ShuffleVector = AdapterVector<
  { poolSize: number },
  number[],
  { picks: number[] }
>;

/** 08 §10: N = 10, K = 3 */
export const SHUFFLE_VECTORS: readonly ShuffleVector[] = [
  {
    name: '08 §10 Shuffle: nonce 0 → result [9, 6, 6], picks [9, 7, 8]',
    config: SHUFFLE_CONFIG,
    nonce: 0,
    rollParams: { poolSize: 10 },
    result: [9, 6, 6],
    outcome: { picks: [9, 7, 8] },
  },
  {
    // Пропозиція до 08 §10: у прикладі з nonce 0 позиції j = 9, 7, 8 не повторюються,
    // тож реалізація без обміну дала б ті самі picks. Тут j = 9, 1, 9: без обміну – [9, 1, 9]
    name: '08 §10 Shuffle: nonce 4 → result [9, 0, 7], picks [9, 1, 0]',
    config: SHUFFLE_CONFIG,
    nonce: 4,
    rollParams: { poolSize: 10 },
    result: [9, 0, 7],
    outcome: { picks: [9, 1, 0] },
  },
];

/** Усі приклади адаптерів з 05, крок 7 і 08 §5–8, §10 */
export const ADAPTER_VECTORS: readonly AdapterVector[] = [
  {
    name: '08 §5 WeightedTable: nonce 0 → 1199 → sticker',
    config: PRIZE_TABLE,
    nonce: 0,
    rollParams: {},
    result: 1199,
    outcome: { prizeId: 'sticker' },
  },
  {
    name: '08 §5 WeightedTable: nonce 2 → 9950 → laptop',
    config: PRIZE_TABLE,
    nonce: 2,
    rollParams: {},
    result: 9950,
    outcome: { prizeId: 'laptop' },
  },
  {
    name: '05 крок 7, 08 §5 WeightedTable: nonce 3 → 7541 → tshirt',
    config: PRIZE_TABLE,
    nonce: 3,
    rollParams: {},
    result: 7541,
    outcome: { prizeId: 'tshirt' },
  },
  {
    name: '08 §6 Threshold: under 5000, 7541 → програш',
    config: THRESHOLD_CONFIG,
    nonce: 3,
    rollParams: { direction: 'under', target: 5000 },
    result: 7541,
    outcome: { win: false, multiplier: 0 },
  },
  {
    name: '08 §6 Threshold: over 5000, 7541 → виграш 1.9803x',
    config: THRESHOLD_CONFIG,
    nonce: 3,
    rollParams: { direction: 'over', target: 5000 },
    result: 7541,
    outcome: { win: true, multiplier: 19_803 },
  },
  {
    // Множник 19800 з того самого рядка 08 §6 – видно лише на виграшному result (nonce 0, 08 §5)
    name: '08 §6 Threshold: under 5000, 1199 → виграш 1.98x',
    config: THRESHOLD_CONFIG,
    nonce: 0,
    rollParams: { direction: 'under', target: 5000 },
    result: 1199,
    outcome: { win: true, multiplier: 19_800 },
  },
  {
    name: '08 §7 Binary: nonce 0 → 1, choice 0 → програш',
    config: BINARY_CONFIG,
    nonce: 0,
    rollParams: { choice: 0 },
    result: 1,
    outcome: { win: false, multiplier: 0 },
  },
  {
    name: '08 §7 Binary: nonce 0 → 1, choice 1 → виграш 1.98x',
    config: BINARY_CONFIG,
    nonce: 0,
    rollParams: { choice: 1 },
    result: 1,
    outcome: { win: true, multiplier: 19_800 },
  },
  {
    name: '08 §8 Sector: nonce 0 → 7, [7] → виграш 36x',
    config: SECTOR_CONFIG,
    nonce: 0,
    rollParams: { selection: [7] },
    result: 7,
    outcome: { win: true, multiplier: 360_000 },
  },
  {
    name: '08 §8 Sector: nonce 0 → 7, [1 … 18] → виграш 2x',
    config: SECTOR_CONFIG,
    nonce: 0,
    rollParams: { selection: sectors(1, 18) },
    result: 7,
    outcome: { win: true, multiplier: 20_000 },
  },
  {
    name: '08 §8 Sector: nonce 3 → 33, [1 … 18] → програш',
    config: SECTOR_CONFIG,
    nonce: 3,
    rollParams: { selection: sectors(1, 18) },
    result: 33,
    outcome: { win: false, multiplier: 0 },
  },
  {
    name: '08 §8 Sector: nonce 3 → 33, [25 … 36] → виграш 3x',
    config: SECTOR_CONFIG,
    nonce: 3,
    rollParams: { selection: sectors(25, 36) },
    result: 33,
    outcome: { win: true, multiplier: 30_000 },
  },
  ...SHUFFLE_VECTORS,
];
