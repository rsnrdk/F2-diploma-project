import { type JsonRecord } from './json';

/** POST /prize-tables: що надсилає платформа (03, крок 1) */
export const PRIZE_TABLE_REQUEST: JsonRecord = {
  gameId: 'prizes_testname',
  gameType: 'weighted_table',
  adapterVersion: 1,
  totalRange: 10_000,
  costOfEntry: 5,
  items: [
    {
      prizeId: 'sticker',
      name: 'Наліпка',
      rangeStart: 0,
      rangeEnd: 5999,
      value: 0.5,
    },
    {
      prizeId: 'tshirt',
      name: 'Футболка',
      rangeStart: 6000,
      rangeEnd: 9499,
      value: 12,
    },
    {
      prizeId: 'laptop',
      name: 'Ноутбук',
      rangeStart: 9500,
      rangeEnd: 9999,
      value: 450,
    },
  ],
};

/** Що додає сервіс реєстрації, а не платформа (03, кроки 4 і 7) */
export const PRIZE_TABLE_METADATA: JsonRecord = {
  prizeTableId: 'prizes_testname_v1',
  platformId: 'platform_A',
  version: 1,
  registeredAt: '2026-09-17T09:00:00.000Z',
  activeFrom: '2026-09-17T09:05:00.000Z',
};

/** enriched_table з 03, крок 4: усі поля, що хешуються, разом із похідними (крок 3) */
export const PRIZE_TABLE: JsonRecord = {
  prizeTableId: 'prizes_testname_v1',
  platformId: 'platform_A',
  gameId: 'prizes_testname',
  gameType: 'weighted_table',
  adapterVersion: 1,
  totalRange: 10_000,
  costOfEntry: 5,
  version: 1,
  items: [
    {
      prizeId: 'sticker',
      name: 'Наліпка',
      rangeStart: 0,
      rangeEnd: 5999,
      probability: 0.6,
      value: 0.5,
    },
    {
      prizeId: 'tshirt',
      name: 'Футболка',
      rangeStart: 6000,
      rangeEnd: 9499,
      probability: 0.35,
      value: 12,
    },
    {
      prizeId: 'laptop',
      name: 'Ноутбук',
      rangeStart: 9500,
      rangeEnd: 9999,
      probability: 0.05,
      value: 450,
    },
  ],
  expectedReturn: 5.4,
  registeredAt: '2026-09-17T09:00:00.000Z',
  activeFrom: '2026-09-17T09:05:00.000Z',
};

/**
 * table_hash = SHA256(JCS(PRIZE_TABLE)) (03, крок 4).
 * У 03, крок 6 тут заглушка "c4a7e1f9b3d60285…"; значення пораховано незалежно (node:crypto)
 */
export const PRIZE_TABLE_HASH =
  '15d8a88dc7c1a407296fe1296173ff0690c84542abc1732403bba1f03a153547';
