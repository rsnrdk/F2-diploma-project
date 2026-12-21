import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { type JsonObject } from '../adapters/adapter';
import {
  canonicalJson,
  type JsonValue,
} from '../canonical-json/canonical-json';
import { sha256Utf8 } from '../hashing/hashing';
import { configHashHex, parseModelConfig } from '../model-config/model-config';
import { NumberStream } from '../number-stream/number-stream';
import { decodeBase64, verifyHash } from '../verifier/signature-verifier';
import { type KeyRing } from './key-ring';
import {
  fail,
  integerOf,
  nullableStringOf,
  objectOf,
  signedRecordOf,
  stringOf,
  timeOf,
  valueOf,
  type VerifyInput,
} from './verify-input';

/**
 * Одна перевірка ланцюжка 07 §4: чиста функція над даними.
 * Нічого не повертає – або проходить, або кидає помилку з причиною.
 * Розраховує на те, що попередні перевірки вже пройшли (07 §4)
 */
export type Check = (input: VerifyInput, keys: KeyRing) => void;

type Reader = (source: JsonObject, key: string) => string | null;

/** left[field] === right[field], інакше fail з обома значеннями */
function expectSame(
  step: string,
  field: string,
  left: JsonObject,
  right: JsonObject,
  read: Reader = stringOf,
): void {
  const leftValue = read(left, field);
  const rightValue = read(right, field);
  if (leftValue !== rightValue) {
    fail(`${step}: ${field} differs: ${leftValue} vs ${rightValue}`);
  }
}

/** Адаптер, конфігурація і rollParams операції – для перевірок 4 і 8 */
function adapterFor(input: VerifyInput, payload: JsonObject) {
  const { adapter, config } = parseModelConfig(input.config);
  const params = adapter.parseRollParams(
    config,
    objectOf(payload, 'rollParams'),
  );
  return { adapter, config, params };
}

/** Розкриті дані пари – для перевірок 7–9 */
function revealPayloadOf(input: VerifyInput): JsonObject {
  return signedRecordOf(objectOf(input.seedPair, 'revealRecord')).payload;
}

/** Перевірка 1: ключ операції сертифіковано root і він діяв у момент операції */
export function checkCertificate(input: VerifyInput, keys: KeyRing): void {
  const { payload, keyId } = signedRecordOf(input.play);
  keys.publicKeyAt(
    keyId,
    stringOf(payload, 'platformId'),
    stringOf(payload, 'timestamp'),
  );
}

/** Перевірка 2: payload операції підписано цим ключем і ніхто його не змінив */
export function checkPlaySignature(input: VerifyInput, keys: KeyRing): void {
  const play = signedRecordOf(input.play);
  keys.verifyRecord(
    play,
    stringOf(play.payload, 'platformId'),
    stringOf(play.payload, 'timestamp'),
    '2.1: play',
  );
}

// 3.3: поля, що прив'язують конфігурацію до операції
const TABLE_BINDING = ['prizeTableId', 'platformId', 'gameId', 'gameType'];

/** Перевірка 3: конфігурація моделі (таблиця призів) – та, що діяла на момент операції */
export function checkModelConfig(input: VerifyInput, keys: KeyRing): void {
  const { payload } = signedRecordOf(input.play);
  const table = input.config;

  // 3.1: таблицю не змінили після реєстрації
  const hash = configHashHex(table);
  const tableHash = stringOf(table, 'table_hash');
  if (hash !== tableHash) {
    fail(`3.1: table_hash ${tableHash}, recomputed ${hash}`);
  }

  // 3.2: її підписав ключ платформи, чинний на момент registeredAt
  const publicKey = keys.publicKeyAt(
    stringOf(table, 'keyId'),
    stringOf(payload, 'platformId'),
    stringOf(table, 'registeredAt'),
  );
  const signature = decodeBase64(stringOf(table, 'table_signature'));
  if (
    signature === null ||
    !verifyHash(publicKey, hexToBytes(hash), signature)
  ) {
    fail('3.2: table_signature is invalid');
  }

  // 3.3: таблиця саме цієї платформи, моделі й версії
  for (const field of TABLE_BINDING) {
    expectSame('3.3', field, table, payload);
  }

  // 3.4: activeFrom <= timestamp < supersededAt (null – версія досі чинна)
  const timestamp = timeOf(payload, 'timestamp');
  const supersededAt =
    table['supersededAt'] === null ? Infinity : timeOf(table, 'supersededAt');
  if (timestamp < timeOf(table, 'activeFrom') || timestamp >= supersededAt) {
    fail('3.4: the table was not active at payload.timestamp');
  }

  // 3.5: структура валідна за правилами адаптера (діри, перетини, межі)
  parseModelConfig(table);
}

/** Перевірка 4: число → результат за тією самою чистою функцією адаптера, що й у roll() */
export function checkOutcome(input: VerifyInput): void {
  const { payload } = signedRecordOf(input.play);
  const { adapter, config, params } = adapterFor(input, payload);

  // 4.1: адаптери повертають JSON-об'єкти, тож їх можна порівняти канонічно
  const outcome = adapter.resolve(valueOf(payload, 'result'), config, params);
  const expected = canonicalJson(outcome as JsonValue);
  const signed = objectOf(payload, 'outcome');
  if (canonicalJson(signed) !== expected) {
    fail(`4.1: outcome ${expected}, payload.outcome ${canonicalJson(signed)}`);
  }

  // 4.2: prizeId є лише в моделей із таблицею призів, у решти – null (05, крок 8)
  const outcomePrizeId = signed['prizeId'];
  const expectedPrizeId =
    typeof outcomePrizeId === 'string' ? outcomePrizeId : null;
  const prizeId = nullableStringOf(payload, 'prizeId');
  if (prizeId !== expectedPrizeId) {
    fail(`4.2: payload.prizeId ${prizeId}, outcome.prizeId ${expectedPrizeId}`);
  }

  // 4.3: платформа показала користувачеві той самий приз
  const { claimedPrizeId } = input;
  if (claimedPrizeId !== undefined && claimedPrizeId !== prizeId) {
    fail(`4.3: claimedPrizeId ${claimedPrizeId}, payload.prizeId ${prizeId}`);
  }
}

// 5.4: поля пари, які мають збігатися з підписаним комітментом (04, крок 6).
// Тоді 5.1–5.3 спираються на підписані значення, а не на голе слово реєстру
const COMMITTED_FIELDS = [
  'seedPairId',
  'platformId',
  'server_seed_hash',
  'createdAt',
];

/** Перевірка 5: операцію зроблено на парі, чий хеш PFaaS підписав ще в generate() */
export function checkCommitBinding(input: VerifyInput, keys: KeyRing): void {
  const { payload } = signedRecordOf(input.play);
  const pair = input.seedPair;

  expectSame('5', 'seedPairId', payload, pair);
  expectSame('5.1', 'server_seed_hash', payload, pair);
  expectSame('5.2', 'platformId', payload, pair);
  if (timeOf(payload, 'timestamp') < timeOf(pair, 'createdAt')) {
    fail('5.3: payload.timestamp is before pair.createdAt');
  }

  // 5.4: комітмент підписано ключем, чинним на момент створення пари
  const commitment = signedRecordOf(objectOf(pair, 'commitment'));
  keys.verifyRecord(
    commitment,
    stringOf(payload, 'platformId'),
    stringOf(commitment.payload, 'createdAt'),
    '5.4: commitment',
  );
  for (const field of COMMITTED_FIELDS) {
    expectSame('5.4', field, commitment.payload, pair);
  }
  expectSame('5.4', 'contextHash', commitment.payload, pair, nullableStringOf);
}

/** Перевірка 6: RevealRecord – підписане "у цій парі було рівно totalRolls операцій" */
export function checkRevealRecord(input: VerifyInput, keys: KeyRing): void {
  const { payload } = signedRecordOf(input.play);
  const pair = input.seedPair;
  if (pair['status'] !== 'revealed') {
    fail(`6: pair status must be revealed, got ${String(pair['status'])}`);
  }
  const reveal = signedRecordOf(objectOf(pair, 'revealRecord'));
  const commitment = signedRecordOf(objectOf(pair, 'commitment')).payload;

  // 6.1: підписано ключем, чинним на момент revealedAt
  keys.verifyRecord(
    reveal,
    stringOf(payload, 'platformId'),
    stringOf(reveal.payload, 'revealedAt'),
    '6.1: RevealRecord',
  );
  expectSame('6.2', 'seedPairId', reveal.payload, payload);
  expectSame('6.3', 'server_seed_hash', reveal.payload, pair);

  const nonce = integerOf(payload, 'nonce');
  const totalRolls = integerOf(reveal.payload, 'totalRolls');
  if (nonce >= totalRolls) {
    fail(`6.4: nonce ${nonce} is not below totalRolls ${totalRolls}`);
  }

  // 6.5: контекст (наприклад, список учасників) між generate() і reveal() не змінився
  expectSame(
    '6.5',
    'contextHash',
    reveal.payload,
    commitment,
    nullableStringOf,
  );
}

/** Перевірка 7: розкрито саме той seed, хеш якого показали в generate() */
export function checkSeedCommitment(input: VerifyInput): void {
  const serverSeed = stringOf(revealPayloadOf(input), 'server_seed');
  const hash = bytesToHex(sha256Utf8(serverSeed));
  const committed = stringOf(input.seedPair, 'server_seed_hash');
  if (hash !== committed) {
    fail(`7.1: SHA256(server_seed) ${hash}, server_seed_hash ${committed}`);
  }
}

/** Перевірка 8: повторюємо roll() – HMAC → потік чисел → rejection sampling → result */
export function checkResultRecompute(input: VerifyInput): void {
  const { payload } = signedRecordOf(input.play);
  const { adapter, config, params } = adapterFor(input, payload);
  const stream = new NumberStream(
    stringOf(revealPayloadOf(input), 'server_seed'),
    stringOf(payload, 'client_seed'),
    integerOf(payload, 'nonce'),
  );

  // Форма 3 (Shuffle) повертає масив, тому порівнюємо канонічний JSON
  const recomputed = canonicalJson(
    adapter.draw(stream, config, params) as JsonValue,
  );
  const signed = canonicalJson(valueOf(payload, 'result'));
  if (recomputed !== signed) {
    fail(`8.1: recomputed ${recomputed}, payload ${signed}`);
  }
}

/** Перевірка 9: у парі рівно totalRolls операцій, nonce 0 … totalRolls − 1, жодну не сховано */
export function checkNonceContinuity(input: VerifyInput, keys: KeyRing): void {
  const { payload } = signedRecordOf(input.play);
  const reveal = revealPayloadOf(input);
  const platformId = stringOf(payload, 'platformId');
  const verifiedNonce = integerOf(payload, 'nonce');
  const totalRolls = integerOf(reveal, 'totalRolls');
  const createdAt = timeOf(input.seedPair, 'createdAt');
  const revealedAt = timeOf(reveal, 'revealedAt');

  // 9.1: рівно totalRolls записів, кожен nonce у межах і без повторів –
  // разом це і є множина {0, 1, …, totalRolls − 1}
  if (input.plays.length !== totalRolls) {
    fail(`9.1: ${input.plays.length} plays, totalRolls ${totalRolls}`);
  }

  const seen = new Set<number>();
  for (const raw of input.plays) {
    const play = signedRecordOf(raw);
    const nonce = integerOf(play.payload, 'nonce');
    if (nonce >= totalRolls) {
      fail(`9.1: nonce ${nonce} is outside 0 … ${totalRolls - 1}`);
    }
    if (seen.has(nonce)) {
      fail(`9.1: nonce ${nonce} is repeated`);
    }
    seen.add(nonce);
    expectSame('9.1', 'seedPairId', play.payload, payload);
    if (
      nonce === verifiedNonce &&
      canonicalJson(play.payload) !== canonicalJson(payload)
    ) {
      fail(`9.1: the registry has another play with nonce ${nonce}`);
    }

    // 9.2: кожен Play проходить перевірку 2
    const timestamp = stringOf(play.payload, 'timestamp');
    keys.verifyRecord(play, platformId, timestamp, `9.2: play ${nonce}`);

    // 9.3: createdAt <= timestamp <= revealedAt
    const time = timeOf(play.payload, 'timestamp');
    if (time < createdAt || time > revealedAt) {
      fail(`9.3: play ${nonce} is outside createdAt … revealedAt`);
    }
  }
}
