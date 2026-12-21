import { createHash, createHmac } from 'node:crypto';
import {
  CLIENT_SEED,
  type Json,
  MERKLE_VECTOR,
  NONCE_VECTORS,
  PRIZE_TABLE,
  PRIZE_TABLE_HASH,
  SERVER_SEED,
  SERVER_SEED_HASH,
  SHUFFLE_VECTORS,
  STREAM_VECTOR,
} from '../index';

/*
 * Самоперевірка векторів без crypto-core: node:crypto (OpenSSL) і пряма арифметика.
 * Ловить помилки переписування з документації. Реалізацію PFaaS перевіряє
 * crypto-core/src/conformance.spec.ts на цих самих векторах
 */

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Блок 0 потоку: HMAC-SHA256(UTF-8 server_seed, "client_seed:nonce") */
function block0(nonce: number): Buffer {
  return createHmac('sha256', SERVER_SEED)
    .update(`${CLIENT_SEED}:${nonce}`)
    .digest();
}

/** RFC 8785 для цих даних = JSON.stringify із відсортованими ключами: ключі ASCII, числа звичайні */
function sortKeys(value: Json): Json {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, item]) => [key, sortKeys(item)]),
    );
  }
  return value;
}

function leafHex(index: number, nickname: string): string {
  const json = JSON.stringify({ index, nickname }); // ключі вже за абеткою
  return sha256Hex(Buffer.concat([Buffer.from([0x00]), Buffer.from(json)]));
}

function nodeHex(left: string, right: string): string {
  return sha256Hex(
    Buffer.concat([
      Buffer.from([0x01]),
      Buffer.from(left, 'hex'),
      Buffer.from(right, 'hex'),
    ]),
  );
}

describe('вектори збігаються з незалежною реалізацією', () => {
  it('04: SERVER_SEED_HASH = SHA256(server_seed)', () => {
    expect(sha256Hex(SERVER_SEED)).toBe(SERVER_SEED_HASH);
  });

  it.each(NONCE_VECTORS)(
    '09 §10: nonce $nonce',
    ({ nonce, hmac, firstChunk, values }) => {
      const block = block0(nonce);
      expect(block.toString('hex')).toBe(hmac);
      expect(block.readUInt32BE(0)).toBe(firstChunk);
      for (const { range, value } of values) {
        // Перший чанк прийнято, лише якщо він нижче maxValid (09 §5)
        expect(firstChunk).toBeLessThan(Math.floor(2 ** 32 / range) * range);
        expect(firstChunk % range).toBe(value);
      }
    },
  );

  it('08 §10: чанки потоку – байти блоку 0 підряд', () => {
    const block = block0(STREAM_VECTOR.nonce);
    const chunks = STREAM_VECTOR.chunks.map((_, i) =>
      block.readUInt32BE(i * 4),
    );
    expect(chunks).toEqual(STREAM_VECTOR.chunks);
  });

  it.each(SHUFFLE_VECTORS)(
    '$name: за псевдокодом 08 §10 на звичайному масиві',
    ({ nonce, rollParams, result, outcome }) => {
      const { poolSize } = rollParams;
      const block = block0(nonce);
      const drawn = result.map((_, i) => {
        const chunk = block.readUInt32BE(i * 4);
        const range = poolSize - i;
        // У цих прикладах жоден чанк не відкинуто: кожен нижче свого maxValid
        expect(chunk).toBeLessThan(Math.floor(2 ** 32 / range) * range);
        return chunk % range;
      });
      expect(drawn).toEqual(result);

      const pool = Array.from({ length: poolSize }, (_, i) => i);
      result.forEach((u, i) => {
        const j = i + u;
        [pool[i], pool[j]] = [pool[j], pool[i]] as [number, number];
      });
      expect(pool.slice(0, result.length)).toEqual(outcome.picks);
    },
  );

  it('03: PRIZE_TABLE_HASH = SHA256(JCS(PRIZE_TABLE))', () => {
    expect(sha256Hex(JSON.stringify(sortKeys(PRIZE_TABLE)))).toBe(
      PRIZE_TABLE_HASH,
    );
  });

  it('12 §3: листи, node_01 і корінь', () => {
    for (const { index, nickname, leaf } of MERKLE_VECTOR.leaves) {
      expect(leafHex(index, nickname)).toBe(leaf);
    }
    const [alice, bob, carol] = MERKLE_VECTOR.leaves;
    expect(nodeHex(alice.leaf, bob.leaf)).toBe(MERKLE_VECTOR.node01);
    expect(nodeHex(MERKLE_VECTOR.node01, carol.leaf)).toBe(MERKLE_VECTOR.root);
  });

  it.each(MERKLE_VECTOR.proofs)(
    '12 §3: доказ для $nickname веде до кореня',
    ({ index, nickname, proof }) => {
      const root = proof.reduce(
        (hash, step) =>
          step.side === 'L'
            ? nodeHex(step.hash, hash)
            : nodeHex(hash, step.hash),
        leafHex(index, nickname),
      );
      expect(root).toBe(MERKLE_VECTOR.root);
    },
  );
});
