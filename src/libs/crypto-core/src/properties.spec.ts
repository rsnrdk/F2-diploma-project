import { bytesToHex } from '@noble/hashes/utils.js';
import fc from 'fast-check';
import {
  buildMerkleTree,
  merkleLeaf,
  merkleProof,
  type MerkleProofStep,
  NumberStream,
  shuffleAdapter,
  uniform,
  verifyMerkleProof,
} from './index';

/*
 * Властивості crypto-core: правила, які мають виконуватися для БУДЬ-ЯКИХ вхідних даних.
 * fast-check генерує сотні випадкових входів. Якщо правило порушено, він зменшує вхід
 * до найпростішого (shrinking) і друкує seed і path, з якими падіння можна повторити:
 * fc.assert(property, { seed, path })
 */

/** Елемент, який точно є в масиві (через noUncheckedIndexedAccess) */
function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`no item at ${index}`);
  }
  return item;
}

// ---------------------------------------------------------------------------
// Вхідні дані операції

interface Operation {
  readonly serverSeed: string;
  readonly clientSeed: string;
  readonly nonce: number;
}

/** Будь-яка операція: server_seed – 32 байти в hex (04, крок 1), client_seed – за 05, крок 5 */
const operationArb: fc.Arbitrary<Operation> = fc.record({
  serverSeed: fc.uint8Array({ minLength: 32, maxLength: 32 }).map(bytesToHex),
  clientSeed: fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/),
  nonce: fc.maxSafeNat(),
});

function streamOf({ serverSeed, clientSeed, nonce }: Operation): NumberStream {
  return new NumberStream(serverSeed, clientSeed, nonce);
}

// ---------------------------------------------------------------------------
// 1. uniform: число завжди в діапазоні (09 §5–6)

/**
 * RANGE: будь-який від 1 до 2^32, а окремо – «найгірші», трохи більші за 2^31:
 * там відкидається майже половина чанків (09 §4), тож відкидання частіші й ідуть
 * по кілька поспіль, іноді аж до наступного блоку ":1"
 */
const rangeArb = fc
  .oneof(
    fc.bigInt({ min: 1n, max: 2n ** 32n }),
    fc.bigInt({ min: 2n ** 31n + 1n, max: 2n ** 31n + 2n ** 20n }),
  )
  .map(Number);

/** Позиція чанка в потоці, у байтах: блок × 32 + зсув */
function positionOf(chunk: { round: number; offset: number }): number {
  return chunk.round * 32 + chunk.offset;
}

describe('uniform: число завжди в діапазоні', () => {
  it('value з 0 … range − 1 – з першого чанка нижче maxValid (09 §6)', () => {
    let withRejections = 0;

    fc.assert(
      fc.property(operationArb, rangeArb, (operation, range) => {
        const result = uniform(streamOf(operation), range);
        expect(Number.isInteger(result.value)).toBe(true);
        expect(result.value).toBeGreaterThanOrEqual(0);
        expect(result.value).toBeLessThan(range);

        // Повторюємо 09 §6 вручну на такому самому потоці:
        // усі чанки ДО прийнятого відкинуто, прийнятий – нижче maxValid
        const maxValid = Math.floor(2 ** 32 / range) * range;
        const replay = streamOf(operation);
        let chunk = replay.next();
        while (positionOf(chunk) < positionOf(result)) {
          expect(chunk.value).toBeGreaterThanOrEqual(maxValid);
          chunk = replay.next();
        }
        expect(positionOf(chunk)).toBe(positionOf(result));
        expect(chunk.value).toBeLessThan(maxValid);
        expect(chunk.value % range).toBe(result.value);

        if (positionOf(result) > 0) {
          withRejections += 1;
        }
      }),
      { numRuns: 1000 },
    );

    // Генератор справді дійшов до відкидань – інакше перевірено б лише легкий шлях
    expect(withRejections).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Shuffle: без повторень (08 §10)

/** Конфігурація Shuffle на k призів */
function shuffleConfig(k: number) {
  return shuffleAdapter.parseConfig({
    prizes: Array.from({ length: k }, (_, i) => ({
      rank: i + 1,
      prizeId: `prize_${i + 1}`,
      name: `Приз ${i + 1}`,
    })),
  });
}

/** Псевдокод 08 §10 буквально: звичайний масив [0, 1, …, N − 1] і обміни */
function fisherYatesOnArray(
  poolSize: number,
  result: readonly number[],
): number[] {
  const pool = Array.from({ length: poolSize }, (_, i) => i);
  result.forEach((u, i) => {
    const j = i + u;
    [pool[i], pool[j]] = [itemAt(pool, j), itemAt(pool, i)];
  });
  return pool.slice(0, result.length);
}

/** Ціле з 0 … max − 1 */
function isIndexBelow(value: number, max: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < max;
}

/**
 * picks – рівно k різних цілих з 0 … N − 1.
 * Один expect на весь масив: при K = 1000 тисячі окремих expect працювали б секундами
 */
function expectDistinctPicks(
  picks: readonly number[],
  poolSize: number,
  k: number,
): void {
  expect(picks).toHaveLength(k);
  expect(new Set(picks).size).toBe(k);
  expect(picks.every((pick) => isIndexBelow(pick, poolSize))).toBe(true);
}

/** Усі допустимі result для N і K: u_i з 0 … N − i − 1 */
function allResults(poolSize: number, k: number): number[][] {
  let results: number[][] = [[]];
  for (let i = 0; i < k; i++) {
    results = results.flatMap((prefix) =>
      Array.from({ length: poolSize - i }, (_, u) => [...prefix, u]),
    );
  }
  return results;
}

/** N: малі (позиції j часто повторюються) і будь-які до 2^32 (віртуальний пул) */
const poolSizeArb = fc.oneof(
  fc.integer({ min: 1, max: 50 }),
  fc.bigInt({ min: 1n, max: 2n ** 32n }).map(Number),
);

describe('Shuffle: без повторень', () => {
  it('resolve: будь-який допустимий result → K різних елементів, як у псевдокоді', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 20 }),
        (poolSize, raw) => {
          // K – скільки чисел вміщається в пул; u_i – у своєму діапазоні 0 … N − i − 1.
          // Пул малий, тож обміни часто зачіпають уже переставлені позиції
          const result = raw
            .slice(0, poolSize)
            .map((x, i) => x % (poolSize - i));
          const k = result.length;
          const { picks } = shuffleAdapter.resolve(result, shuffleConfig(k), {
            poolSize,
          });
          expectDistinctPicks(picks, poolSize, k);
          expect(picks).toEqual(fisherYatesOnArray(poolSize, result));
        },
      ),
    );
  });

  it('N ≤ 6, усі result: різні result → різні picks, тож кожен з N!/(N−K)! варіантів рівноймовірний', () => {
    for (let poolSize = 1; poolSize <= 6; poolSize++) {
      for (let k = 1; k <= poolSize; k++) {
        const config = shuffleConfig(k);
        const results = allResults(poolSize, k);
        const outcomes = new Set(
          results.map((result) =>
            shuffleAdapter.resolve(result, config, { poolSize }).picks.join(),
          ),
        );
        // results.length = N × (N − 1) × … × (N − K + 1) = N!/(N−K)!.
        // Різних picks стільки ж – кожен упорядкований вибір дає рівно один result
        expect(outcomes.size).toBe(results.length);
      }
    }
  });

  it('draw + resolve: для будь-яких seed, N і K – K різних елементів пулу', () => {
    fc.assert(
      fc.property(
        operationArb,
        poolSizeArb,
        fc.integer({ min: 1, max: 1000 }),
        (operation, poolSize, maxK) => {
          const k = Math.min(maxK, poolSize); // K <= N і K <= 1000 (08 §10)
          const config = shuffleConfig(k);
          const params = shuffleAdapter.parseRollParams(config, { poolSize });
          const result = shuffleAdapter.draw(
            streamOf(operation),
            config,
            params,
          );
          // u_i з 0 … N − i − 1 (08 §10)
          expect(result.every((u, i) => isIndexBelow(u, poolSize - i))).toBe(
            true,
          );
          const { picks } = shuffleAdapter.resolve(result, config, params);
          expectDistinctPicks(picks, poolSize, k);
        },
      ),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Дерево Меркла: доказ проходить завжди, підробка – ніколи (12 §3)

/** Нікнейм: будь-які графеми Unicode (кирилиця, емодзі, …), від 1 до 64 */
const nicknameArb = fc.string({
  unit: 'grapheme',
  minLength: 1,
  maxLength: 64,
});

/**
 * Учасники: від 1 до 200. Дублікати дереву не заважають – їх відсіює імпорт (12 §2).
 * size: 'large' – інакше fast-check генерує не більше ~12 елементів, і maxLength лише межа
 */
const participantsArb = fc.array(nicknameArb, {
  minLength: 1,
  maxLength: 200,
  size: 'large',
});

function treeOf(nicknames: readonly string[]) {
  return buildMerkleTree(
    nicknames.map((nickname, index) => merkleLeaf(index, nickname)),
  );
}

/** Інший hex тієї самої довжини: змінено перший символ */
function tamperHex(hex: string): string {
  return (hex.startsWith('0') ? '1' : '0') + hex.slice(1);
}

/** Схоже на крок доказу, але зіпсоване: невідомий бік, не hex, не 32 байти */
const stepLikeArb = fc.record({
  side: fc.constantFrom('L', 'R', 'X', ''),
  hash: fc.oneof(fc.string(), fc.uint8Array({ maxLength: 40 }).map(bytesToHex)),
});

/**
 * Доказ від учасника – чужий JSON, тож будь-що: зовсім не масив або масив
 * з null, undefined, числами, «майже кроками». Просте fc.anything() сюди майже не доходить
 */
const garbageProofArb = fc.oneof(
  fc.anything(),
  fc.array(fc.oneof(fc.anything(), stepLikeArb)),
);

describe('дерево Меркла: коректність доказів', () => {
  it('доказ кожного учасника проходить і має не більше ⌈log2 n⌉ кроків', () => {
    fc.assert(
      fc.property(participantsArb, (nicknames) => {
        const tree = treeOf(nicknames);
        const maxSteps = Math.ceil(Math.log2(nicknames.length));
        nicknames.forEach((nickname, index) => {
          const proof = merkleProof(tree, index);
          expect(proof.length).toBeLessThanOrEqual(maxSteps);
          expect(verifyMerkleProof(index, nickname, proof, tree.root)).toBe(
            true,
          );
        });
      }),
    );
  });

  it('будь-яка підробка доказу → false', () => {
    fc.assert(
      fc.property(
        participantsArb,
        fc.nat(),
        fc.nat(),
        (nicknames, rawIndex, rawStep) => {
          const tree = treeOf(nicknames);
          const index = rawIndex % nicknames.length;
          const nickname = itemAt(nicknames, index);
          const proof = merkleProof(tree, index);
          const verify = (
            i: number,
            nick: string,
            steps: readonly MerkleProofStep[],
            root = tree.root,
          ) => verifyMerkleProof(i, nick, steps, root);

          expect(verify(index, nickname, proof)).toBe(true); // контроль
          expect(verify(index, `${nickname}x`, proof)).toBe(false); // інший нікнейм
          expect(verify(index + 1, nickname, proof)).toBe(false); // інша позиція
          expect(verify(index, nickname, proof, tamperHex(tree.root))).toBe(
            false,
          ); // інший корінь
          expect(
            verify(index, nickname, [...proof, { side: 'R', hash: tree.root }]),
          ).toBe(false); // зайвий крок

          if (proof.length > 0) {
            const step = rawStep % proof.length;
            const changed = (
              change: (s: MerkleProofStep) => MerkleProofStep,
            ): MerkleProofStep[] =>
              proof.map((s, i) => (i === step ? change(s) : s));

            expect(
              verify(
                index,
                nickname,
                changed((s) => ({ ...s, hash: tamperHex(s.hash) })),
              ),
            ).toBe(false); // інший сусідній хеш
            expect(
              verify(
                index,
                nickname,
                changed((s) => ({ ...s, side: s.side === 'L' ? 'R' : 'L' })),
              ),
            ).toBe(false); // інший бік
            expect(
              verify(
                index,
                nickname,
                proof.filter((_, i) => i !== step),
              ),
            ).toBe(false); // пропущений крок
          }
        },
      ),
    );
  });

  it('будь-яка зміна списку (заміна, додавання, видалення) змінює корінь', () => {
    fc.assert(
      fc.property(
        participantsArb,
        fc.nat(),
        nicknameArb,
        (nicknames, rawIndex, other) => {
          const root = treeOf(nicknames).root;
          const index = rawIndex % nicknames.length;

          if (other !== itemAt(nicknames, index)) {
            const replaced = nicknames.map((n, i) => (i === index ? other : n));
            expect(treeOf(replaced).root).not.toBe(root);
          }
          expect(treeOf([...nicknames, other]).root).not.toBe(root);
          if (nicknames.length > 1) {
            expect(treeOf(nicknames.slice(0, -1)).root).not.toBe(root);
          }
        },
      ),
    );
  });

  it('сміття замість доказу → false, а не виняток', () => {
    fc.assert(
      fc.property(
        fc.nat(),
        nicknameArb,
        garbageProofArb,
        fc.string(),
        (index, nickname, proof, root) => {
          // Приведення типу – саме те, що станеться після JSON.parse у верифікаторі
          const steps = proof as readonly MerkleProofStep[];
          expect(verifyMerkleProof(index, nickname, steps, root)).toBe(false);
        },
      ),
    );
  });
});
