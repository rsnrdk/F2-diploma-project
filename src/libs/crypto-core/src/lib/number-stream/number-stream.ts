import { hmacSha256 } from '@pfaas/crypto-core';

// Один HMAC-SHA256 – 32 байти = 8 чанків по 4 байти (09 §6)
const BLOCK_SIZE = 32;
const CHUNK_SIZE = 4;

export interface StreamChunk {
  /**uint32: від 0 до 2^32 - 1 */
  readonly value: number;
  /** Номер блоку: 0 – "client_seed:nonce", 1 – "client_seed:nonce:1", … */
  readonly round: number;
  /** Зсув чанка всередині блоку в байтах: 0, 4, …, 28 */
  readonly offset: number;
}

/** 4 байти з позиції offset як беззнакове 32-бітне число, старший байт першим (big-endian) */
export function readUint32BE(bytes: Uint8Array, offset: number): number {
  // byteOffset і byteLength обов'язкові: bytes може бути шматком (subarray) більшого буфера
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(offset, false); // false = big-endian
}

/**
 * Потік чисел за 08 §10: блок 0 ‖ блок 1 ‖ блок 2 ‖ …, по 8 чанків uint32 у кожному.
 * Кожен next() бере наступний чанк; новий блок рахується, лише коли попередній вичерпано.
 */
export class NumberStream {
  private block: Uint8Array;
  private round: number = 0;
  private offset: number = 0;

  constructor(
    private readonly serverSeed: string,
    private readonly clientSeed: string,
    private readonly nonce: number,
  ) {
    // Блок 0 потрібен будь-якій операції, тому рахуємо його одразу.
    // Заодно некоректні вхідні дані дають помилку тут, а не на першому next()
    this.block = hmacSha256(serverSeed, clientSeed, nonce);
  }

  next(): StreamChunk {
    if (this.offset === BLOCK_SIZE) {
      this.round += 1;
      this.offset = 0;
      this.block = hmacSha256(
        this.serverSeed,
        this.clientSeed,
        this.nonce,
        this.round,
      );
    }

    const chunk: StreamChunk = {
      value: readUint32BE(this.block, this.offset),
      round: this.round,
      offset: this.offset,
    };

    this.offset += CHUNK_SIZE;
    return chunk;
  }
}
