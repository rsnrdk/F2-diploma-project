import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { canonicalJson } from '../canonical-json/canonical-json';
import { decodeHex } from '../verifier/signature-verifier';

// Префікси розрізняють листи й вузли: вузол неможливо видати за лист (12 §3)
const LEAF_PREFIX = new Uint8Array([0x00]);
const NODE_PREFIX = new Uint8Array([0x01]);

/** Крок доказу: сусідній хеш і з якого боку він стоїть (12 §3) */
export interface MerkleProofStep {
  readonly side: 'L' | 'R';
  /** 64 hex-символи */
  readonly hash: string;
}

/** Побудоване дерево: усі рівні, щоб доказ для будь-кого брався без перерахунку */
export interface MerkleTree {
  /** levels[0] – листи, останній рівень – [корінь] */
  readonly levels: readonly (readonly Uint8Array[])[];
  /** merkleRoot: 64 hex-символи в нижньому регістрі */
  readonly root: string;
}

/** leaf_i = SHA256(0x00 ‖ UTF-8(JCS({ index, nickname }))) */
export function merkleLeaf(index: number, nickname: string): Uint8Array {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new RangeError('index must be a non-negative integer');
  }
  const json = canonicalJson({ index, nickname });
  return sha256(concatBytes(LEAF_PREFIX, utf8ToBytes(json)));
}

/** node = SHA256(0x01 ‖ left ‖ right) */
export function merkleNode(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256(concatBytes(NODE_PREFIX, left, right));
}

/** Наступний рівень: пари → вузли; непарний останній переходить вгору без змін */
function nextLevel(level: readonly Uint8Array[]): Uint8Array[] {
  const next: Uint8Array[] = [];
  let left: Uint8Array | undefined;
  for (const hash of level) {
    if (left === undefined) {
      left = hash;
    } else {
      next.push(merkleNode(left, hash));
      left = undefined;
    }
  }
  if (left !== undefined) {
    next.push(left); // не дублюється!
  }
  return next;
}

/** Будує дерево з листів (порядок листів = порядок учасників після сортування) */
export function buildMerkleTree(leaves: readonly Uint8Array[]): MerkleTree {
  let level: readonly Uint8Array[] = [...leaves];
  const levels = [level];
  while (level.length > 1) {
    level = nextLevel(level);
    levels.push(level);
  }

  const [root] = level;
  if (root === undefined) {
    throw new RangeError('Merkle tree needs at least one leaf');
  }
  return { levels, root: bytesToHex(root) };
}

/** Доказ для листа index: сусідні хеші від листа до кореня */
export function merkleProof(
  tree: MerkleTree,
  index: number,
): MerkleProofStep[] {
  const [leaves] = tree.levels;
  if (
    leaves === undefined ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= leaves.length
  ) {
    throw new RangeError('index is outside the tree');
  }

  const proof: MerkleProofStep[] = [];
  let position = index;
  for (const level of tree.levels) {
    const isLeft = position % 2 === 0;
    const sibling = level[isLeft ? position + 1 : position - 1];
    // Сусіда немає: вузол останній непарний (або це корінь) – кроку немає
    if (sibling !== undefined) {
      proof.push({ side: isLeft ? 'R' : 'L', hash: bytesToHex(sibling) });
    }
    position = Math.floor(position / 2);
  }
  return proof;
}

/**
 * Перевірка учасником: лист рахується тут же з (index, nickname),
 * тому підсунути внутрішній вузол замість листа неможливо.
 * Доказ приходить ззовні як JSON, тож будь-яке сміття (не масив, null замість кроку,
 * не hex, невідомий бік) → false, а не виняток
 */
export function verifyMerkleProof(
  index: number,
  nickname: string,
  proof: readonly MerkleProofStep[],
  root: string,
): boolean {
  try {
    let current = merkleLeaf(index, nickname);
    for (const step of proof) {
      // Довжину не перевіряємо: сусід не з 32 байтів дасть інший корінь –
      // збіг означав би колізію SHA-256
      const sibling = decodeHex(step.hash);
      if (sibling === null) {
        return false;
      }
      if (step.side === 'L') {
        current = merkleNode(sibling, current);
      } else if (step.side === 'R') {
        current = merkleNode(current, sibling);
      } else {
        return false;
      }
    }
    return bytesToHex(current) === root;
  } catch {
    return false;
  }
}
