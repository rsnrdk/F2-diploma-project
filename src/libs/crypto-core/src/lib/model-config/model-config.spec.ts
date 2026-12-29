import { InvalidConfigError, type JsonObject } from '../adapters/adapter';
import { binaryAdapter } from '../adapters/binary';
import { weightedTableAdapter } from '../adapters/weighted-table';
import { canonicalHashHex } from '../hashing/hashing';
import {
  configHashHex,
  hashedConfigFields,
  parseModelConfig,
  prepareConfig,
} from './model-config';

// Тіло POST /prize-tables з 03, крок 1
const RAW_TABLE: JsonObject = {
  gameId: 'prizes_testname',
  gameType: 'weighted_table',
  adapterVersion: 1,
  totalRange: 10000,
  costOfEntry: 5.0,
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
      value: 12.0,
    },
    {
      prizeId: 'laptop',
      name: 'Ноутбук',
      rangeStart: 9500,
      rangeEnd: 9999,
      value: 450.0,
    },
  ],
};

const RAW_BINARY: JsonObject = {
  gameId: 'coin',
  gameType: 'binary',
  adapterVersion: 1,
  multiplier: 19800,
};

// Збережена таблиця з 03, кроки 4 і 6: хешовані поля + поля реєстру
const STORED_TABLE: JsonObject = {
  ...prepareConfig(RAW_TABLE),
  prizeTableId: 'prizes_testname_v1',
  platformId: 'platform_A',
  version: 1,
  registeredAt: '2026-09-17T09:00:00.000Z',
  activeFrom: '2026-09-17T09:05:00.000Z',
  table_hash: 'c4a7e1f9b3d60285',
  table_signature: '9e2f',
  keyId: 'platform_A_signing_key_v1',
  status: 'active',
  supersededAt: null,
};

describe('parseModelConfig', () => {
  it('обирає адаптер за gameType і adapterVersion і валідує ним конфігурацію', () => {
    const { adapter, config } = parseModelConfig(RAW_TABLE);
    expect(adapter).toBe(weightedTableAdapter);
    expect(config).toEqual(weightedTableAdapter.parseConfig(RAW_TABLE));
  });

  it('збережена таблиця з метаданими теж валідна (07, перевірка 3.5)', () => {
    expect(parseModelConfig(STORED_TABLE).adapter).toBe(weightedTableAdapter);
  });

  it('конфігурація іншої моделі', () => {
    const { adapter, config } = parseModelConfig({
      gameType: 'binary',
      adapterVersion: 1,
      multiplier: 19800,
    });
    expect(adapter).toBe(binaryAdapter);
    expect(config).toEqual({ multiplier: 19800 });
  });

  it.each([
    ['без gameType', { adapterVersion: 1 }],
    ['gameType не рядок', { gameType: 1, adapterVersion: 1 }],
    ['без adapterVersion', { gameType: 'binary' }],
    ['adapterVersion рядком', { gameType: 'binary', adapterVersion: '1' }],
    ['adapterVersion 0', { gameType: 'binary', adapterVersion: 0 }],
    ['невідома версія', { gameType: 'binary', adapterVersion: 2 }],
    ['невідомий gameType', { gameType: 'dice', adapterVersion: 1 }],
  ])('відхиляє: %s', (_name, patch) => {
    expect(() => parseModelConfig({ multiplier: 19800, ...patch })).toThrow(
      InvalidConfigError,
    );
  });

  it('adapterVersion 0 відхиляє саме правило adapterVersion', () => {
    expect(() =>
      parseModelConfig({ gameType: 'binary', adapterVersion: 0 }),
    ).toThrow('adapterVersion must be an integer from 1');
  });

  it('помилка адаптера доходить до викликача', () => {
    expect(() => parseModelConfig({ ...RAW_TABLE, totalRange: 10001 })).toThrow(
      'values 10000 to 10000 are not covered',
    );
  });
});

describe('prepareConfig (03, кроки 2–3)', () => {
  it('додає probability і expectedReturn до таблиці, перевірені поля зберігає', () => {
    const prepared = prepareConfig(RAW_TABLE);
    expect(prepared['gameId']).toBe('prizes_testname');
    expect(prepared['expectedReturn']).toBe(5.4);
    expect(prepared['items']).toEqual([
      expect.objectContaining({ prizeId: 'sticker', probability: 0.6 }),
      expect.objectContaining({ prizeId: 'tshirt', probability: 0.35 }),
      expect.objectContaining({ prizeId: 'laptop', probability: 0.05 }),
    ]);
  });

  it('заявлені клієнтом probability і expectedReturn перезаписуються (03, крок 3)', () => {
    const items = RAW_TABLE['items'] as JsonObject[];
    const lying: JsonObject = {
      ...RAW_TABLE,
      items: items.map((item) => ({ ...item, probability: 0.99 })),
      expectedReturn: 0.01,
    };
    expect(prepareConfig(lying)).toEqual(prepareConfig(RAW_TABLE));
  });

  it('моделі без похідних полів повертаються як є', () => {
    expect(prepareConfig(RAW_BINARY)).toEqual(RAW_BINARY);
  });

  it.each<[string, JsonObject]>([
    // Для binary повернення ніхто не рахує: підпис PFaaS під ним був би оманою
    ['expectedReturn', { ...RAW_BINARY, expectedReturn: 0.99 }],
    ['platformId', { ...RAW_TABLE, platformId: 'platform_B' }],
    ['version', { ...RAW_TABLE, version: 7 }],
    ['table_hash', { ...RAW_TABLE, table_hash: 'c4a7' }],
    ['margin', { ...RAW_TABLE, margin: 100 }], // поле іншого адаптера
    [
      'items.1.color',
      {
        ...RAW_TABLE,
        items: (RAW_TABLE['items'] as JsonObject[]).map((item, i) =>
          i === 1 ? { ...item, color: 'red' } : item,
        ),
      },
    ],
    [
      'prizes.0.value',
      {
        gameId: 'draw',
        gameType: 'shuffle',
        adapterVersion: 1,
        prizes: [{ rank: 1, prizeId: 'laptop', name: 'Ноутбук', value: 450 }],
      },
    ],
  ])('невідоме поле %s – помилка з його назвою', (path, raw) => {
    expect(() => prepareConfig(raw)).toThrow(
      new InvalidConfigError(`unknown field ${path}`),
    );
  });

  it.each([
    [undefined, 'gameId must be a non-empty string'],
    ['a/b', 'gameId must be 1 to 64 characters'],
  ])('gameId %j відхиляється', (gameId, message) => {
    const raw = { ...RAW_BINARY, gameId } as JsonObject;
    expect(() => prepareConfig(raw)).toThrow(message);
  });

  it('невалідна конфігурація не готується', () => {
    expect(() => prepareConfig({ ...RAW_TABLE, items: [] })).toThrow(
      InvalidConfigError,
    );
  });
});

describe('хеш конфігурації (03, крок 4; 07, перевірка 3.1)', () => {
  it('hashedConfigFields прибирає поля реєстру й підпису', () => {
    const hashed = hashedConfigFields(STORED_TABLE);
    for (const key of [
      'table_hash',
      'table_signature',
      'keyId',
      'status',
      'supersededAt',
    ]) {
      expect(hashed).not.toHaveProperty(key);
    }
    expect(hashed).toHaveProperty('prizeTableId', 'prizes_testname_v1');
    expect(hashed).toHaveProperty('adapterVersion', 1);
    expect(hashed).toHaveProperty('expectedReturn', 5.4);
  });

  it('configHashHex = SHA-256 канонічного JSON хешованих полів', () => {
    expect(configHashHex(STORED_TABLE)).toBe(
      canonicalHashHex(hashedConfigFields(STORED_TABLE)),
    );
    expect(configHashHex(STORED_TABLE)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('status і supersededAt не змінюють хеш (03, крок 6)', () => {
    expect(
      configHashHex({
        ...STORED_TABLE,
        status: 'superseded',
        supersededAt: '2026-10-01T00:00:00.000Z',
      }),
    ).toBe(configHashHex(STORED_TABLE));
  });

  it.each([
    ['prizeTableId', { prizeTableId: 'prizes_testname_v2' }],
    ['adapterVersion', { adapterVersion: 2 }],
    ['activeFrom', { activeFrom: '2026-09-17T09:06:00.000Z' }],
    ['expectedReturn', { expectedReturn: 5.41 }],
  ])('зміна хешованого поля %s змінює хеш', (_name, patch) => {
    expect(configHashHex({ ...STORED_TABLE, ...patch })).not.toBe(
      configHashHex(STORED_TABLE),
    );
  });

  it('0.50 і 0.5 дають однаковий хеш (RFC 8785)', () => {
    expect(configHashHex({ ...STORED_TABLE, costOfEntry: 5.0 })).toBe(
      configHashHex({ ...STORED_TABLE, costOfEntry: 5 }),
    );
  });
});
