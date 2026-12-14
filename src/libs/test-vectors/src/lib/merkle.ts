/** Лист дерева: учасник після нормалізації й сортування (12 §2) і його хеш */
export interface MerkleLeafVector {
  readonly index: number;
  readonly nickname: string;
  /** SHA256(0x00 ‖ UTF-8(JCS({ index, nickname }))) */
  readonly leaf: string;
}

/** Доказ участі: сусідні хеші від листа до кореня */
export interface MerkleProofVector {
  readonly index: number;
  readonly nickname: string;
  readonly proof: readonly {
    readonly side: 'L' | 'R';
    readonly hash: string;
  }[];
}

export interface MerkleVector {
  /** Рівно три листи, як у таблиці 12 §3: alice, bob, carol */
  readonly leaves: readonly [
    MerkleLeafVector,
    MerkleLeafVector,
    MerkleLeafVector,
  ];
  /** SHA256(0x01 ‖ leaf_0 ‖ leaf_1) */
  readonly node01: string;
  /** SHA256(0x01 ‖ node_01 ‖ leaf_2): carol без пари переходить вгору без змін */
  readonly root: string;
  readonly proofs: readonly MerkleProofVector[];
}

const ALICE =
  '94fcc004e609c6b1bb4f95ff8cb9f2d189284e11cc520b2243314f26612a31ea';
const BOB = '6d209cae6cd3410a65c418c5132ee29cac7f9c761268cb190685b9de2b74d8fd';
const CAROL =
  '01e084bcc9f03cb6325cac4d94a0492ff74902da28c58fe3f0e8d6716d9fabe9';
const NODE_01 =
  'd28cc8116d5b10e9869feae66c98f9f99ce49b4adbc4050b11f1b336b3973fea';

/**
 * 12 §3: alice, bob, carol. У документі є доказ лише для bob;
 * докази alice і carol складено з тих самих хешів таблиці
 */
export const MERKLE_VECTOR: MerkleVector = {
  leaves: [
    { index: 0, nickname: 'alice', leaf: ALICE },
    { index: 1, nickname: 'bob', leaf: BOB },
    { index: 2, nickname: 'carol', leaf: CAROL },
  ],
  node01: NODE_01,
  root: '93dee5832c3ad24e3a9734a5f8367ea214816a3bb29f779d9c80e2820fd0b649',
  proofs: [
    {
      index: 0,
      nickname: 'alice',
      proof: [
        { side: 'R', hash: BOB },
        { side: 'R', hash: CAROL },
      ],
    },
    {
      index: 1,
      nickname: 'bob',
      proof: [
        { side: 'L', hash: ALICE },
        { side: 'R', hash: CAROL },
      ],
    },
    {
      // carol без пари на рівні листів: перший крок доказу – одразу node_01
      index: 2,
      nickname: 'carol',
      proof: [{ side: 'L', hash: NODE_01 }],
    },
  ],
};
