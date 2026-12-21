import { bytesToHex } from '@noble/hashes/utils.js';
import {
  buildMerkleTree,
  merkleLeaf,
  merkleNode,
  merkleProof,
  type MerkleProofStep,
  verifyMerkleProof,
} from './merkle';

// Тестовий вектор з 12 §3
const LEAF_0 =
  '94fcc004e609c6b1bb4f95ff8cb9f2d189284e11cc520b2243314f26612a31ea';
const LEAF_1 =
  '6d209cae6cd3410a65c418c5132ee29cac7f9c761268cb190685b9de2b74d8fd';
const LEAF_2 =
  '01e084bcc9f03cb6325cac4d94a0492ff74902da28c58fe3f0e8d6716d9fabe9';
const NODE_01 =
  'd28cc8116d5b10e9869feae66c98f9f99ce49b4adbc4050b11f1b336b3973fea';
const ROOT = '93dee5832c3ad24e3a9734a5f8367ea214816a3bb29f779d9c80e2820fd0b649';

const leaf0 = merkleLeaf(0, 'alice');
const leaf1 = merkleLeaf(1, 'bob');
const leaf2 = merkleLeaf(2, 'carol');
const leaves = [leaf0, leaf1, leaf2];
const tree = buildMerkleTree(leaves);

/** Дерево з n учасників user0 … user(n-1) */
function treeOf(n: number) {
  const names = Array.from({ length: n }, (_, i) => `user${i}`);
  return {
    names,
    tree: buildMerkleTree(names.map((name, i) => merkleLeaf(i, name))),
  };
}

describe('тестовий вектор 12 §3', () => {
  it('листи', () => {
    expect(leaves.map((leaf) => bytesToHex(leaf))).toEqual([
      LEAF_0,
      LEAF_1,
      LEAF_2,
    ]);
  });

  it('вузол і корінь', () => {
    expect(bytesToHex(merkleNode(leaf0, leaf1))).toBe(NODE_01);
    expect(tree.root).toBe(ROOT);
  });

  it('carol переходить вгору без змін', () => {
    expect(tree.levels.map((level) => level.map((h) => bytesToHex(h)))).toEqual(
      [[LEAF_0, LEAF_1, LEAF_2], [NODE_01, LEAF_2], [ROOT]],
    );
  });

  it.each([
    [
      0,
      'alice',
      [
        { side: 'R', hash: LEAF_1 },
        { side: 'R', hash: LEAF_2 },
      ],
    ],
    [
      1,
      'bob',
      [
        { side: 'L', hash: LEAF_0 },
        { side: 'R', hash: LEAF_2 },
      ],
    ],
    [2, 'carol', [{ side: 'L', hash: NODE_01 }]],
  ])('доказ для %i (%s)', (index, nickname, expected) => {
    expect(merkleProof(tree, index)).toEqual(expected);
    expect(
      verifyMerkleProof(index, nickname, merkleProof(tree, index), ROOT),
    ).toBe(true);
  });
});

describe('merkleLeaf', () => {
  it.each([-1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])(
    'index %d → RangeError',
    (index) => {
      expect(() => merkleLeaf(index, 'alice')).toThrow(
        new RangeError('index must be a non-negative integer'),
      );
    },
  );
});

describe('buildMerkleTree', () => {
  it('порожній список → RangeError', () => {
    expect(() => buildMerkleTree([])).toThrow(
      new RangeError('Merkle tree needs at least one leaf'),
    );
  });

  it('один учасник: корінь = лист, доказ порожній', () => {
    const single = buildMerkleTree([leaf0]);
    expect(single.root).toBe(LEAF_0);
    expect(merkleProof(single, 0)).toEqual([]);
    expect(verifyMerkleProof(0, 'alice', [], LEAF_0)).toBe(true);
  });

  it('зміна вхідного масиву не ламає дерево', () => {
    const input = [...leaves];
    const built = buildMerkleTree(input);
    input.pop();
    expect(built.levels[0]).toHaveLength(3);
  });

  it('кожен учасник доводить себе для n = 1 … 33', () => {
    for (let n = 1; n <= 33; n++) {
      const { names, tree: t } = treeOf(n);
      names.forEach((name, index) => {
        const proof = merkleProof(t, index);
        expect(proof.length).toBeLessThanOrEqual(Math.ceil(Math.log2(n)));
        expect(verifyMerkleProof(index, name, proof, t.root)).toBe(true);
      });
    }
  });

  it('100 000 учасників → доказ не довший за 17 хешів', () => {
    const { tree: big } = treeOf(100_000);
    expect(merkleProof(big, 0)).toHaveLength(17);
    expect(merkleProof(big, 99_999).length).toBeLessThanOrEqual(17);
  });
});

describe('merkleProof', () => {
  it.each([-1, 3, 1.5, NaN])('index %d поза деревом → RangeError', (index) => {
    expect(() => merkleProof(tree, index)).toThrow(
      new RangeError('index is outside the tree'),
    );
  });

  it('дерево без рівнів → RangeError', () => {
    expect(() => merkleProof({ levels: [], root: '' }, 0)).toThrow(RangeError);
  });
});

describe('verifyMerkleProof', () => {
  const bobProof = merkleProof(tree, 1);

  it.each<[string, number, string, readonly MerkleProofStep[], string]>([
    ['інший нікнейм', 1, 'bobby', bobProof, ROOT],
    ['інший індекс', 2, 'bob', bobProof, ROOT],
    ['інший корінь', 1, 'bob', bobProof, NODE_01],
    ['корінь у верхньому регістрі', 1, 'bob', bobProof, ROOT.toUpperCase()],
    ['переставлені кроки', 1, 'bob', [...bobProof].reverse(), ROOT],
    ['бракує кроку', 1, 'bob', bobProof.slice(0, 1), ROOT],
    ['зайвий крок', 1, 'bob', [...bobProof, { side: 'R', hash: LEAF_0 }], ROOT],
    [
      'інший бік',
      1,
      'bob',
      [
        { side: 'R', hash: LEAF_0 },
        { side: 'R', hash: LEAF_2 },
      ],
      ROOT,
    ],
    ['хеш не hex', 1, 'bob', [{ side: 'L', hash: 'zz' }], ROOT],
    ['хеш 31 байт', 1, 'bob', [{ side: 'L', hash: LEAF_0.slice(2) }], ROOT],
    [
      'невідомий бік',
      1,
      'bob',
      [
        { side: 'X' as 'L', hash: LEAF_0 },
        { side: 'R', hash: LEAF_2 },
      ],
      ROOT,
    ],
    ["від'ємний індекс", -1, 'bob', bobProof, ROOT],
    ['самотній сурогат', 1, '\ud800', bobProof, ROOT],
    // Доказ – чужий JSON: TypeScript його форму не гарантує (перший знайшов fast-check)
    [
      'undefined замість кроку',
      1,
      'bob',
      [undefined] as unknown as MerkleProofStep[],
      ROOT,
    ],
    [
      'null замість кроку',
      1,
      'bob',
      [null] as unknown as MerkleProofStep[],
      ROOT,
    ],
    ['доказ – не масив', 1, 'bob', {} as unknown as MerkleProofStep[], ROOT],
  ])('%s → false', (_name, index, nickname, proof, root) => {
    expect(verifyMerkleProof(index, nickname, proof, root)).toBe(false);
  });
});
