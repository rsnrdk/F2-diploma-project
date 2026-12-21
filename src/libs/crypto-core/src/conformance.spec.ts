import { bytesToHex } from '@noble/hashes/utils.js';
import {
  ADAPTER_VECTORS,
  CLIENT_SEED,
  MERKLE_VECTOR,
  NONCE_VECTORS,
  PRIZE_TABLE,
  PRIZE_TABLE_HASH,
  PRIZE_TABLE_METADATA,
  PRIZE_TABLE_REQUEST,
  SERVER_SEED,
  SERVER_SEED_HASH,
  STREAM_VECTOR,
} from '@pfaas/test-vectors';
import {
  buildMerkleTree,
  configHashHex,
  hmacSha256,
  merkleLeaf,
  merkleProof,
  NumberStream,
  parseModelConfig,
  prepareConfig,
  sha256Utf8,
  uniform,
  verifyMerkleProof,
} from './index';

/*
 * Відповідність документації: кожен приклад з 01–12 (@pfaas/test-vectors) відтворюється
 * через публічний API crypto-core – так, як його викликатимуть core-api і верифікатор
 */

function streamFor(nonce: number): NumberStream {
  return new NumberStream(SERVER_SEED, CLIENT_SEED, nonce);
}

describe('еталонні вектори документації', () => {
  it('04, крок 2: server_seed_hash', () => {
    expect(bytesToHex(sha256Utf8(SERVER_SEED))).toBe(SERVER_SEED_HASH);
  });

  describe.each(NONCE_VECTORS)(
    '09 §10: nonce $nonce',
    ({ nonce, hmac, firstChunk, values }) => {
      it('HMAC блоку 0', () => {
        expect(bytesToHex(hmacSha256(SERVER_SEED, CLIENT_SEED, nonce))).toBe(
          hmac,
        );
      });

      it('перший чанк потоку', () => {
        expect(streamFor(nonce).next()).toEqual({
          value: firstChunk,
          round: 0,
          offset: 0,
        });
      });

      it.each(values)('RANGE = $range → $value', ({ range, value }) => {
        expect(uniform(streamFor(nonce), range)).toEqual({
          value,
          round: 0,
          offset: 0,
        });
      });
    },
  );

  it('08 §10: потік чисел – чанки блоку 0 підряд', () => {
    const stream = streamFor(STREAM_VECTOR.nonce);
    const chunks = STREAM_VECTOR.chunks.map(() => stream.next().value);
    expect(chunks).toEqual(STREAM_VECTOR.chunks);
  });

  describe('03: таблиця призів', () => {
    it('крок 3: probability і expectedReturn рахує сервіс', () => {
      const prepared = prepareConfig(PRIZE_TABLE_REQUEST);
      expect({ ...PRIZE_TABLE_METADATA, ...prepared }).toEqual(PRIZE_TABLE);
    });

    it('крок 4: table_hash', () => {
      expect(configHashHex(PRIZE_TABLE)).toBe(PRIZE_TABLE_HASH);
    });
  });

  // Той самий шлях, що в roll() (05, кроки 5–7) і в перевірці 8 ланцюжка 07
  it.each(ADAPTER_VECTORS)(
    '$name',
    ({ config, nonce, rollParams, result, outcome }) => {
      const { adapter, config: parsed } = parseModelConfig(config);
      const params = adapter.parseRollParams(parsed, rollParams);
      const drawn = adapter.draw(streamFor(nonce), parsed, params);
      expect(drawn).toEqual(result);
      expect(adapter.resolve(drawn, parsed, params)).toEqual(outcome);
    },
  );

  describe('12 §3: дерево Меркла учасників', () => {
    const tree = buildMerkleTree(
      MERKLE_VECTOR.leaves.map(({ index, nickname }) =>
        merkleLeaf(index, nickname),
      ),
    );

    it('рівні дерева: carol без пари переходить вгору без змін', () => {
      const [alice, bob, carol] = MERKLE_VECTOR.leaves;
      expect(tree.levels.map((level) => level.map(bytesToHex))).toEqual([
        [alice.leaf, bob.leaf, carol.leaf],
        [MERKLE_VECTOR.node01, carol.leaf],
        [MERKLE_VECTOR.root],
      ]);
      expect(tree.root).toBe(MERKLE_VECTOR.root);
    });

    it.each(MERKLE_VECTOR.proofs)(
      'доказ для $nickname',
      ({ index, nickname, proof }) => {
        expect(merkleProof(tree, index)).toEqual(proof);
        expect(
          verifyMerkleProof(index, nickname, proof, MERKLE_VECTOR.root),
        ).toBe(true);
      },
    );
  });
});
