import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { type JsonObject } from '../adapters/adapter';
import { type JsonValue } from '../canonical-json/canonical-json';
import { canonicalHash, sha256Utf8 } from '../hashing/hashing';
import {
  configHashHex,
  hashedConfigFields,
  parseModelConfig,
  prepareConfig,
} from '../model-config/model-config';
import { NumberStream } from '../number-stream/number-stream';
import * as certifiedKeyModule from '../verifier/certified-key';
import { type VerifyInput } from './verify-input';
import { type CheckId, type CheckResult, verifyPlay } from './verify-play';

// ---------- Тестовий світ: усе підписано тестовими ключами, як це зробив би PFaaS ----------

const ROOT_SECRET = new Uint8Array(32).fill(1);
const PLATFORM_SECRET = new Uint8Array(32).fill(2);
const OTHER_SECRET = new Uint8Array(32).fill(3);

const KEY_ID = 'platform_A_signing_key_v1';
const KEY_V2 = 'platform_A_signing_key_v2';
const PLATFORM_ID = 'platform_A';
const SEED_PAIR_ID = 'sp_7f3a9e1c-4d8b-4b05-9e2f-1a4c7d3b6029';

// 09 §10 і 04, крок 5
const SERVER_SEED =
  'a3f1c9e2b47d0158f9e6c3a1d8b520476e4f1a9c8d3b7205e1f4a6c9b8d3e072';
const SEED_HASH =
  'a62c731548bd4fca755b5ccba74cb354e66b3a254f0f908b478e235eeb153637';
const CLIENT_SEED = 'player_ibghgibh_42x';
const OTHER_HASH = '11'.repeat(32);
const CONTEXT_HASH = 'ab'.repeat(32);

// Ключ діє рік, таблиця – з 1 жовтня, пара живе 13 жовтня з 09:00 до 12:30
const ISSUED_AT = '2026-09-17T10:00:00.000Z';
const VALID_UNTIL = '2027-09-17T10:00:00.000Z';
const REGISTERED_AT = '2026-10-01T00:00:00.000Z';
const CREATED_AT = '2026-10-13T09:00:00.000Z';
const REVEALED_AT = '2026-10-13T12:30:00.000Z';

/** Час операції: nonce 0 – 10:00, nonce 1 – 10:01, … */
function playTime(nonce: number): string {
  return new Date(
    Date.parse('2026-10-13T10:00:00.000Z') + nonce * 60_000,
  ).toISOString();
}

// Таблиця призів із 03, крок 1
const PRIZE_TABLE: JsonObject = {
  gameId: 'prizes_testname',
  gameType: 'weighted_table',
  adapterVersion: 1,
  totalRange: 10000,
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

// Shuffle з 08 §10
const SHUFFLE: JsonObject = {
  gameId: 'draw_42',
  gameType: 'shuffle',
  adapterVersion: 1,
  prizes: [
    { rank: 1, prizeId: 'laptop', name: 'Ноутбук' },
    { rank: 2, prizeId: 'phone', name: 'Телефон' },
    { rank: 3, prizeId: 'headset', name: 'Навушники' },
  ],
};

/** Підписаний запис реєстру { payload, signature, keyId } */
function signed(
  payload: JsonObject,
  secret = PLATFORM_SECRET,
  keyId = KEY_ID,
): JsonObject {
  const signature = ed25519.sign(canonicalHash(payload), secret);
  return { payload, signature: base64.encode(signature), keyId };
}

/** Сертифікат ключа, підписаний root (02); overrides – уже після підпису */
function certificate(
  fields: Partial<certifiedKeyModule.CertificationFields> = {},
  overrides: JsonObject = {},
  rootSecret = ROOT_SECRET,
): JsonObject {
  const certified = {
    platformId: PLATFORM_ID,
    public_key: bytesToHex(ed25519.getPublicKey(PLATFORM_SECRET)),
    keyId: KEY_ID,
    issuedAt: ISSUED_AT,
    validUntil: VALID_UNTIL,
    ...fields,
  };
  const rootSignature = ed25519.sign(
    canonicalHash(certifiedKeyModule.certificationPayload(certified)),
    rootSecret,
  );
  return {
    ...certified,
    root_signature: base64.encode(rootSignature),
    status: 'active',
    revokedAt: null,
    ...overrides,
  };
}

/** Другий ключ тієї самої платформи (ротація, 02) */
function certificateV2(
  fields: Partial<certifiedKeyModule.CertificationFields> = {},
): JsonObject {
  return certificate({
    keyId: KEY_V2,
    public_key: bytesToHex(ed25519.getPublicKey(OTHER_SECRET)),
    ...fields,
  });
}

/** 03, кроки 4–6: хеш, підпис хешу і незахешовані поля реєстру */
function signConfig(
  enriched: JsonObject,
  secret = PLATFORM_SECRET,
  keyId = KEY_ID,
): JsonObject {
  const hash = configHashHex(enriched);
  const signature = ed25519.sign(hexToBytes(hash), secret);
  return {
    ...enriched,
    table_hash: hash,
    table_signature: base64.encode(signature),
    keyId,
    status: 'active',
    supersededAt: null,
  };
}

/** Реєстрація конфігурації (03, кроки 1–6) */
function registerConfig(model: JsonObject, metadata: JsonObject = {}) {
  return signConfig({
    prizeTableId: `${String(model['gameId'])}_v1`,
    platformId: PLATFORM_ID,
    ...prepareConfig(model),
    version: 1,
    registeredAt: REGISTERED_AT,
    activeFrom: REGISTERED_AT,
    ...metadata,
  });
}

/** Чесна операція: те, що порахував би roll() (05, кроки 5–8) */
function honestPayload(
  config: JsonObject,
  nonce: number,
  rollParams: JsonObject,
): JsonObject {
  const { adapter, config: parsed } = parseModelConfig(config);
  const params = adapter.parseRollParams(parsed, rollParams);
  const stream = new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
  const result = adapter.draw(stream, parsed, params) as JsonValue;
  const outcome = adapter.resolve(result, parsed, params) as JsonObject;
  return {
    playId: `play_${nonce}`,
    seedPairId: SEED_PAIR_ID,
    platformId: PLATFORM_ID,
    gameId: String(config['gameId']),
    gameType: String(config['gameType']),
    prizeTableId: String(config['prizeTableId']),
    server_seed_hash: SEED_HASH,
    client_seed: CLIENT_SEED,
    nonce,
    result,
    prizeId: outcome['prizeId'] ?? null,
    rollParams,
    outcome,
    timestamp: playTime(nonce),
  };
}

interface WorldOptions {
  readonly model?: JsonObject;
  readonly rollParams?: JsonObject;
  /** Скільки операцій у парі */
  readonly totalRolls?: number;
  /** Яку з них перевіряємо */
  readonly nonce?: number;
  readonly createdAt?: string;
}

/** Чесна пара після reveal(): конфігурація, totalRolls операцій, комітмент і RevealRecord */
function world({
  model = PRIZE_TABLE,
  rollParams = {},
  totalRolls = 4,
  nonce = 3,
  createdAt = CREATED_AT,
}: WorldOptions = {}): VerifyInput {
  const config = registerConfig(model);
  const plays = Array.from({ length: totalRolls }, (_, n) =>
    signed(honestPayload(config, n, rollParams)),
  );
  const play = plays[nonce];
  if (play === undefined) {
    throw new Error(`no play with nonce ${nonce}`);
  }

  const commitment = {
    seedPairId: SEED_PAIR_ID,
    platformId: PLATFORM_ID,
    userId: 'user_8821',
    server_seed_hash: SEED_HASH,
    contextHash: null,
    maxRolls: 1000,
    expiresAt: '2026-10-14T09:00:00.000Z',
    createdAt,
  };
  const reveal = {
    seedPairId: SEED_PAIR_ID,
    platformId: PLATFORM_ID,
    server_seed: SERVER_SEED,
    server_seed_hash: SEED_HASH,
    contextHash: null,
    totalRolls,
    createdAt,
    revealedAt: REVEALED_AT,
  };

  return {
    rootPublicKey: ed25519.getPublicKey(ROOT_SECRET),
    play,
    keys: [certificate()],
    config,
    seedPair: {
      seedPairId: SEED_PAIR_ID,
      platformId: PLATFORM_ID,
      status: 'revealed',
      server_seed_hash: SEED_HASH,
      contextHash: null,
      createdAt,
      maxRolls: 1000,
      expiresAt: commitment.expiresAt,
      commitment: signed(commitment),
      revealRecord: signed(reveal),
    },
    plays,
  };
}

// ---------- Підробки: змінюємо одне місце, решту лишаємо чесною ----------

const honest = world();

function payloadOf(record: JsonValue | undefined): JsonObject {
  return (record as JsonObject)['payload'] as JsonObject;
}

/** Операція з nonce n чесного світу */
function playAt(n: number): JsonObject {
  const play = honest.plays[n];
  if (play === undefined) {
    throw new Error(`no play with nonce ${n}`);
  }
  return play;
}

/** Копія об'єкта без одного поля */
function without(object: JsonObject, key: string): JsonObject {
  return Object.fromEntries(
    Object.entries(object).filter(([name]) => name !== key),
  );
}

/** Операцію змінено і ПЕРЕПІДПИСАНО – так, ніби це зробив сам PFaaS */
function withPlay(patch: JsonObject, input = honest): VerifyInput {
  return { ...input, play: signed({ ...payloadOf(input.play), ...patch }) };
}

/** Незахешовані поля пари з реєстру (їх ніхто не підписує) */
function withPair(patch: JsonObject, input = honest): VerifyInput {
  return { ...input, seedPair: { ...input.seedPair, ...patch } };
}

function withCommitment(patch: JsonObject): VerifyInput {
  const payload = payloadOf(honest.seedPair['commitment']);
  return withPair({ commitment: signed({ ...payload, ...patch }) });
}

function withReveal(patch: JsonObject, input = honest): VerifyInput {
  const payload = payloadOf(input.seedPair['revealRecord']);
  return withPair({ revealRecord: signed({ ...payload, ...patch }) }, input);
}

function withPlays(plays: readonly JsonObject[]): VerifyInput {
  return { ...honest, plays };
}

/** Операція з nonce n чесного світу, змінена й перепідписана */
function playWith(n: number, patch: JsonObject): JsonObject {
  return signed({ ...payloadOf(playAt(n)), ...patch });
}

const ORDER: readonly CheckId[] = [
  'certificate',
  'play_signature',
  'prize_table',
  'prize_mapping',
  'commit_binding',
  'reveal_signature',
  'seed_commitment',
  'result_recompute',
  'nonce_continuity',
];

function statuses(checks: readonly CheckResult[]): string[] {
  return checks.map((check) => check.status);
}

/** Падає саме перевірка id з причиною reason; попередні пройшли, наступні пропущено */
function expectFailure(input: VerifyInput, id: CheckId, reason: string): void {
  const result = verifyPlay(input);
  const index = ORDER.indexOf(id);
  expect(result.verdict).toBe('FAILED');
  expect(result.checks[index]).toEqual({ id, status: 'fail', reason });
  expect(statuses(result.checks)).toEqual([
    ...Array<string>(index).fill('pass'),
    'fail',
    ...Array<string>(ORDER.length - index - 1).fill('skipped'),
  ]);
}

type Case = [string, () => VerifyInput, string];

// ---------- Тести ----------

describe('чесні дані', () => {
  it('тестовий світ відтворює приклад із 05: nonce 3 → 7541 → tshirt', () => {
    expect(payloadOf(honest.play)).toMatchObject({
      nonce: 3,
      result: 7541,
      prizeId: 'tshirt',
      outcome: { prizeId: 'tshirt' },
    });
  });

  it('VERIFIED: усі 9 перевірок пройдено, у порядку 07 §6', () => {
    expect(verifyPlay(honest)).toEqual({
      verdict: 'VERIFIED',
      checks: ORDER.map((id) => ({ id, status: 'pass' })),
    });
  });

  it.each([0, 1, 2, 3])('кожна операція пари: nonce %i', (nonce) => {
    expect(verifyPlay(world({ nonce })).verdict).toBe('VERIFIED');
  });

  it('claimedPrizeId збігається з prizeId', () => {
    expect(verifyPlay({ ...honest, claimedPrizeId: 'tshirt' }).verdict).toBe(
      'VERIFIED',
    );
  });

  it('Shuffle (08 §10): result – масив, prizeId – null', () => {
    const input = world({
      model: SHUFFLE,
      rollParams: { poolSize: 10, drandRound: 34471357 },
      nonce: 0,
    });
    expect(payloadOf(input.play)).toMatchObject({
      result: [9, 6, 6],
      outcome: { picks: [9, 7, 8] },
      prizeId: null,
    });
    expect(verifyPlay(input).verdict).toBe('VERIFIED');
  });

  it('ротація ключа (02): таблиця підписана v1, операція – v2', () => {
    const input: VerifyInput = {
      ...honest,
      play: signed(payloadOf(honest.play), OTHER_SECRET, KEY_V2),
      keys: [certificate(), certificateV2()],
    };
    expect(verifyPlay(input).verdict).toBe('VERIFIED');
  });

  it('ключ відкликали ПІСЛЯ операцій – вони лишаються чесними (07, 1.4)', () => {
    const revoked = certificate(
      {},
      { status: 'revoked', revokedAt: '2026-12-01T00:00:00.000Z' },
    );
    expect(verifyPlay({ ...honest, keys: [revoked] }).verdict).toBe('VERIFIED');
  });

  it('межі часу: операція в мить створення пари й мить reveal', () => {
    const atCreation = world({ nonce: 0, createdAt: playTime(0) });
    expect(verifyPlay(atCreation).verdict).toBe('VERIFIED');

    const atReveal = withPlays([
      playAt(0),
      playAt(1),
      playWith(2, { timestamp: REVEALED_AT }),
      playAt(3),
    ]);
    expect(verifyPlay(atReveal).verdict).toBe('VERIFIED');
  });

  it('межі таблиці: activeFrom == timestamp – чинна, supersededAt == timestamp – ні', () => {
    const activeNow = registerConfig(PRIZE_TABLE, { activeFrom: playTime(3) });
    expect(verifyPlay({ ...honest, config: activeNow }).verdict).toBe(
      'VERIFIED',
    );

    const supersededLater = { ...honest.config, supersededAt: playTime(4) };
    expect(verifyPlay({ ...honest, config: supersededLater }).verdict).toBe(
      'VERIFIED',
    );
  });

  it('сертифікат перевіряється root-ключем один раз на keyId', () => {
    // root_signature читається лише для перевірки 1.1 – рахуємо, скільки разів.
    // Без jest.spyOn на модулі: підміна експорту працює лише в CommonJS (Jest),
    // а в браузері модулі – ESM, і їхні експорти змінити не можна
    const cert = certificate();
    let rootSignatureReads = 0;
    const counted = Object.defineProperty({ ...cert }, 'root_signature', {
      enumerable: true,
      get: () => {
        rootSignatureReads += 1;
        return cert['root_signature'];
      },
    });
    expect(verifyPlay({ ...honest, keys: [counted] }).verdict).toBe('VERIFIED');
    expect(rootSignatureReads).toBe(1);
  });
});

describe('до reveal()', () => {
  const active = withPair({ status: 'active', revealRecord: null });

  it('PENDING_REVEAL: 1–5 пройдено, 6–9 чекають на server_seed', () => {
    const result = verifyPlay(active);
    expect(result.verdict).toBe('PENDING_REVEAL');
    expect(statuses(result.checks)).toEqual([
      ...Array<string>(5).fill('pass'),
      ...Array<string>(4).fill('pending'),
    ]);
  });

  it('підробка до reveal() – однаково FAILED', () => {
    const result = verifyPlay({ ...active, claimedPrizeId: 'laptop' });
    expect(result.verdict).toBe('FAILED');
    expect(statuses(result.checks)).toEqual([
      'pass',
      'pass',
      'pass',
      'fail',
      ...Array<string>(5).fill('skipped'),
    ]);
  });
});

describe('1 – сертифікат ключа', () => {
  it.each<Case>([
    [
      'сертифіката немає в реєстрі',
      () => ({ ...honest, keys: [] }),
      `1.1: certificate ${KEY_ID} not found`,
    ],
    [
      'сертифікат підписав не root PFaaS',
      () => ({ ...honest, keys: [certificate({}, {}, OTHER_SECRET)] }),
      `1.1: root signature of ${KEY_ID} is invalid`,
    ],
    [
      'root підписав не hex-ключ',
      () => ({ ...honest, keys: [certificate({ public_key: 'zz' })] }),
      `1.1: public_key of ${KEY_ID} is not hex`,
    ],
    [
      'сертифікат неправильної форми',
      () => ({ ...honest, keys: [certificate({}, { status: 'lost' })] }),
      "InvalidCertifiedKeyError: status must be 'active' or 'revoked'",
    ],
    [
      'ключ іншої платформи',
      () => ({ ...honest, keys: [certificate({ platformId: 'platform_B' })] }),
      `1.2: key ${KEY_ID} belongs to platform_B, not platform_A`,
    ],
    [
      'операція після validUntil',
      () => ({ ...honest, keys: [certificate({ validUntil: playTime(3) })] }),
      `1.3–1.4: key ${KEY_ID} was not valid at ${playTime(3)}`,
    ],
    [
      'операція після відкликання ключа',
      () => ({
        ...honest,
        keys: [certificate({}, { status: 'revoked', revokedAt: playTime(2) })],
      }),
      `1.3–1.4: key ${KEY_ID} was not valid at ${playTime(3)}`,
    ],
    [
      'у записі операції немає keyId',
      () => ({ ...honest, play: { ...honest.play, keyId: '' } }),
      'keyId must be a non-empty string',
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'certificate', reason);
  });
});

describe('2 – підпис операції', () => {
  it.each<Case>([
    [
      'payload змінено після підпису',
      () => ({
        ...honest,
        play: {
          ...honest.play,
          payload: { ...payloadOf(honest.play), prizeId: 'laptop' },
        },
      }),
      '2.1: play signature is invalid',
    ],
    [
      'підпис не base64',
      () => ({ ...honest, play: { ...honest.play, signature: 'not base64!' } }),
      '2.1: play signature is invalid',
    ],
    [
      'підписано іншим ключем під тим самим keyId',
      () => ({ ...honest, play: signed(payloadOf(honest.play), OTHER_SECRET) }),
      '2.1: play signature is invalid',
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'play_signature', reason);
  });
});

describe('3 – конфігурація моделі', () => {
  const tampered = { ...honest.config, costOfEntry: 1 };
  // Без tshirt: значення 6000 … 9499 не покриває жоден приз
  const holeItems = [
    {
      prizeId: 'sticker',
      name: 'Наліпка',
      rangeStart: 0,
      rangeEnd: 5999,
      value: 0.5,
    },
    {
      prizeId: 'laptop',
      name: 'Ноутбук',
      rangeStart: 9500,
      rangeEnd: 9999,
      value: 450,
    },
  ];

  it.each<Case>([
    [
      'таблицю змінили після реєстрації',
      () => ({ ...honest, config: tampered }),
      `3.1: table_hash ${String(honest.config['table_hash'])}, recomputed ${configHashHex(tampered)}`,
    ],
    [
      'хеш перерахували, але підпис старий',
      () => ({
        ...honest,
        config: { ...tampered, table_hash: configHashHex(tampered) },
      }),
      '3.2: table_signature is invalid',
    ],
    [
      'таблицю підписала інша платформа',
      () => ({
        ...honest,
        config: signConfig(
          hashedConfigFields(honest.config),
          OTHER_SECRET,
          'platform_B_signing_key_v1',
        ),
        keys: [
          certificate(),
          certificate({
            platformId: 'platform_B',
            keyId: 'platform_B_signing_key_v1',
            public_key: bytesToHex(ed25519.getPublicKey(OTHER_SECRET)),
          }),
        ],
      }),
      '1.2: key platform_B_signing_key_v1 belongs to platform_B, not platform_A',
    ],
    [
      'таблицю зареєстровано до видачі ключа',
      () => ({
        ...honest,
        config: registerConfig(PRIZE_TABLE, {
          registeredAt: '2026-09-01T00:00:00.000Z',
          activeFrom: '2026-09-01T00:00:00.000Z',
        }),
      }),
      `1.3–1.4: key ${KEY_ID} was not valid at 2026-09-01T00:00:00.000Z`,
    ],
    [
      'інша версія таблиці',
      () => ({
        ...honest,
        config: registerConfig(PRIZE_TABLE, {
          prizeTableId: 'prizes_testname_v2',
        }),
      }),
      '3.3: prizeTableId differs: prizes_testname_v2 vs prizes_testname_v1',
    ],
    [
      'таблиця іншої платформи',
      () => ({
        ...honest,
        config: registerConfig(PRIZE_TABLE, { platformId: 'platform_B' }),
      }),
      '3.3: platformId differs: platform_B vs platform_A',
    ],
    [
      'таблиця іншої моделі',
      () => ({
        ...honest,
        config: registerConfig(
          { ...PRIZE_TABLE, gameId: 'other_game' },
          { prizeTableId: 'prizes_testname_v1' },
        ),
      }),
      '3.3: gameId differs: other_game vs prizes_testname',
    ],
    [
      'payload заявляє інший тип моделі',
      () => withPlay({ gameType: 'threshold' }),
      '3.3: gameType differs: weighted_table vs threshold',
    ],
    [
      'операція до activeFrom',
      () => ({
        ...honest,
        config: registerConfig(PRIZE_TABLE, { activeFrom: playTime(4) }),
      }),
      '3.4: the table was not active at payload.timestamp',
    ],
    [
      'операція в мить supersededAt (діяла вже нова версія)',
      () => ({
        ...honest,
        config: { ...honest.config, supersededAt: playTime(3) },
      }),
      '3.4: the table was not active at payload.timestamp',
    ],
    [
      'supersededAt не є часом',
      () => ({
        ...honest,
        config: { ...honest.config, supersededAt: 'never' },
      }),
      'supersededAt must be UTC ISO-8601 with milliseconds',
    ],
    [
      'дірка в діапазонах, хоч усе підписано',
      () => ({
        ...honest,
        config: signConfig({
          ...hashedConfigFields(honest.config),
          items: holeItems,
        }),
      }),
      'InvalidConfigError: values 6000 to 9499 are not covered by any prize',
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'prize_table', reason);
  });
});

describe('4 – число → результат', () => {
  const shuffle = world({
    model: SHUFFLE,
    rollParams: { poolSize: 10 },
    nonce: 0,
  });

  it.each<Case>([
    [
      'PFaaS підписав не той приз',
      () => withPlay({ prizeId: 'laptop', outcome: { prizeId: 'laptop' } }),
      '4.1: outcome {"prizeId":"tshirt"}, payload.outcome {"prizeId":"laptop"}',
    ],
    [
      'prizeId не збігається з outcome',
      () => withPlay({ prizeId: 'laptop' }),
      '4.2: payload.prizeId laptop, outcome.prizeId tshirt',
    ],
    [
      'платформа показала інший приз',
      () => ({ ...honest, claimedPrizeId: 'laptop' }),
      '4.3: claimedPrizeId laptop, payload.prizeId tshirt',
    ],
    [
      'Shuffle з prizeId',
      () => withPlay({ prizeId: 'laptop' }, shuffle),
      '4.2: payload.prizeId laptop, outcome.prizeId null',
    ],
    [
      'Shuffle: поміняли poolSize і перепідписали',
      () => withPlay({ rollParams: { poolSize: 9 } }, shuffle),
      'RangeError: result[0] must be an integer from 0 to 8',
    ],
    [
      'result поза діапазоном таблиці',
      () => withPlay({ result: 10000 }),
      'RangeError: result must be an integer from 0 to 9999',
    ],
    [
      'немає result',
      () => ({
        ...honest,
        play: signed(without(payloadOf(honest.play), 'result')),
      }),
      'result is missing',
    ],
    [
      'rollParams – не об’єкт',
      () => withPlay({ rollParams: [] }),
      'rollParams must be an object',
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'prize_mapping', reason);
  });
});

describe('5 – прив’язка до commit', () => {
  it.each<Case>([
    [
      'операція з іншої пари',
      () => withPlay({ seedPairId: 'sp_other' }),
      `5: seedPairId differs: sp_other vs ${SEED_PAIR_ID}`,
    ],
    [
      'інший хеш seed',
      () => withPlay({ server_seed_hash: OTHER_HASH }),
      `5.1: server_seed_hash differs: ${OTHER_HASH} vs ${SEED_HASH}`,
    ],
    [
      'пару приписали іншій платформі',
      () => withPair({ platformId: 'platform_B' }),
      '5.2: platformId differs: platform_A vs platform_B',
    ],
    [
      'операція до створення пари',
      () => withPair({ createdAt: playTime(4) }),
      '5.3: payload.timestamp is before pair.createdAt',
    ],
    [
      'createdAt не є часом',
      () => withPair({ createdAt: 'yesterday' }),
      'createdAt must be UTC ISO-8601 with milliseconds',
    ],
    [
      'комітмент змінено після підпису',
      () =>
        withPair({
          commitment: {
            ...(honest.seedPair['commitment'] as JsonObject),
            payload: {
              ...payloadOf(honest.seedPair['commitment']),
              contextHash: CONTEXT_HASH,
            },
          },
        }),
      '5.4: commitment signature is invalid',
    ],
    [
      'комітмент іншої пари',
      () => withCommitment({ seedPairId: 'sp_other' }),
      `5.4: seedPairId differs: sp_other vs ${SEED_PAIR_ID}`,
    ],
    [
      'комітмент іншої платформи',
      () => withCommitment({ platformId: 'platform_B' }),
      '5.4: platformId differs: platform_B vs platform_A',
    ],
    [
      'у комітменті інший хеш seed',
      () => withCommitment({ server_seed_hash: OTHER_HASH }),
      `5.4: server_seed_hash differs: ${OTHER_HASH} vs ${SEED_HASH}`,
    ],
    [
      'реєстр змінив createdAt пари',
      () => withCommitment({ createdAt: '2026-10-13T08:00:00.000Z' }),
      `5.4: createdAt differs: 2026-10-13T08:00:00.000Z vs ${CREATED_AT}`,
    ],
    [
      'у комітменті інший контекст',
      () => withCommitment({ contextHash: CONTEXT_HASH }),
      `5.4: contextHash differs: ${CONTEXT_HASH} vs null`,
    ],
    [
      'комітмент підписано ключем, виданим уже після створення пари',
      () => ({
        ...withPair({
          commitment: signed(
            payloadOf(honest.seedPair['commitment']),
            OTHER_SECRET,
            KEY_V2,
          ),
        }),
        keys: [
          certificate(),
          certificateV2({ issuedAt: '2026-10-13T09:30:00.000Z' }),
        ],
      }),
      `1.3–1.4: key ${KEY_V2} was not valid at ${CREATED_AT}`,
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'commit_binding', reason);
  });
});

describe('6 – RevealRecord', () => {
  it.each<Case>([
    [
      'невідомий статус пари',
      () => withPair({ status: 'closed' }),
      '6: pair status must be revealed, got closed',
    ],
    [
      'revealed, але RevealRecord немає',
      () => withPair({ revealRecord: null }),
      'revealRecord must be an object',
    ],
    [
      'totalRolls змінено після підпису',
      () =>
        withPair({
          revealRecord: {
            ...(honest.seedPair['revealRecord'] as JsonObject),
            payload: {
              ...payloadOf(honest.seedPair['revealRecord']),
              totalRolls: 3,
            },
          },
        }),
      '6.1: RevealRecord signature is invalid',
    ],
    [
      'RevealRecord іншої пари',
      () => withReveal({ seedPairId: 'sp_other' }),
      `6.2: seedPairId differs: sp_other vs ${SEED_PAIR_ID}`,
    ],
    [
      'розкрито хеш іншого seed',
      () => withReveal({ server_seed_hash: OTHER_HASH }),
      `6.3: server_seed_hash differs: ${OTHER_HASH} vs ${SEED_HASH}`,
    ],
    [
      'операція з nonce >= totalRolls',
      () => withReveal({ totalRolls: 3 }),
      '6.4: nonce 3 is not below totalRolls 3',
    ],
    [
      'контекст змінився між generate() і reveal()',
      () => withReveal({ contextHash: CONTEXT_HASH }),
      `6.5: contextHash differs: ${CONTEXT_HASH} vs null`,
    ],
    [
      'RevealRecord підписано ключем, що вже не діяв',
      () => ({
        ...withPair({
          revealRecord: signed(
            payloadOf(honest.seedPair['revealRecord']),
            OTHER_SECRET,
            KEY_V2,
          ),
        }),
        keys: [
          certificate(),
          certificateV2({ validUntil: '2026-10-13T12:00:00.000Z' }),
        ],
      }),
      `1.3–1.4: key ${KEY_V2} was not valid at ${REVEALED_AT}`,
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'reveal_signature', reason);
  });
});

describe('7 – commit-reveal', () => {
  it('розкрито інший seed', () => {
    const otherSeed = 'b'.repeat(64);
    expectFailure(
      withReveal({ server_seed: otherSeed }),
      'seed_commitment',
      `7.1: SHA256(server_seed) ${bytesToHex(sha256Utf8(otherSeed))}, server_seed_hash ${SEED_HASH}`,
    );
  });
});

describe('8 – перерахунок результату', () => {
  it('PFaaS підписав інше число з узгодженим призом', () => {
    expectFailure(
      withPlay({
        result: 4508,
        prizeId: 'sticker',
        outcome: { prizeId: 'sticker' },
      }),
      'result_recompute',
      '8.1: recomputed 7541, payload 4508',
    );
  });

  it('Shuffle: масиви порівнюються цілком', () => {
    const shuffle = world({
      model: SHUFFLE,
      rollParams: { poolSize: 10 },
      nonce: 0,
    });
    const otherPicks = withPlay(
      { result: [9, 6, 5], outcome: { picks: [9, 7, 1] } },
      shuffle,
    );
    expectFailure(
      otherPicks,
      'result_recompute',
      '8.1: recomputed [9,6,6], payload [9,6,5]',
    );
  });
});

describe('9 – безперервність nonce', () => {
  const play0 = playAt(0);
  const play1 = playAt(1);
  const play2 = playAt(2);
  const play3 = playAt(3);

  it.each<Case>([
    [
      'операцію сховали (дірка)',
      () => withPlays([play0, play2, play3]),
      '9.1: 3 plays, totalRolls 4',
    ],
    [
      'зайва операція',
      () => withPlays([...honest.plays, playWith(3, { nonce: 4 })]),
      '9.1: 5 plays, totalRolls 4',
    ],
    [
      'дірку замаскували повтором',
      () => withPlays([play0, play0, play2, play3]),
      '9.1: nonce 0 is repeated',
    ],
    [
      'nonce поза межами',
      () => withPlays([play0, play1, playWith(2, { nonce: 4 }), play3]),
      '9.1: nonce 4 is outside 0 … 3',
    ],
    [
      'дірку закрили операцією з іншої пари',
      () =>
        withPlays([
          play0,
          playWith(1, { seedPairId: 'sp_other' }),
          play2,
          play3,
        ]),
      `9.1: seedPairId differs: sp_other vs ${SEED_PAIR_ID}`,
    ],
    [
      'у реєстрі інша операція з тим самим nonce',
      () => withPlays([play0, play1, play2, playWith(3, { playId: 'play_x' })]),
      '9.1: the registry has another play with nonce 3',
    ],
    [
      'підпис однієї з операцій зіпсовано',
      () =>
        withPlays([
          play0,
          { ...play1, signature: String(play0['signature']) },
          play2,
          play3,
        ]),
      '9.2: play 1 signature is invalid',
    ],
    [
      'операція після reveal()',
      () =>
        withPlays([
          play0,
          play1,
          playWith(2, { timestamp: '2026-10-13T12:30:00.001Z' }),
          play3,
        ]),
      '9.3: play 2 is outside createdAt … revealedAt',
    ],
    [
      'операція до створення пари',
      () =>
        withPlays([
          playWith(0, { timestamp: '2026-10-13T08:59:59.999Z' }),
          play1,
          play2,
          play3,
        ]),
      '9.3: play 0 is outside createdAt … revealedAt',
    ],
  ])('%s', (_name, make, reason) => {
    expectFailure(make(), 'nonce_continuity', reason);
  });
});
