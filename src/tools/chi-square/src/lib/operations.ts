import { createHash } from 'node:crypto';
import { NumberStream } from '@pfaas/crypto-core';

/** Скільки операцій на один server_seed, далі – новий seed, як після ротації (04) */
export const OPERATIONS_PER_SEED = 10_000;

/**
 * server_seed номер index – SHA-256 від seed експерименту. У сервісі seed випадковий
 * (04, крок 1), тут – похідний: тоді будь-який запуск повторюється з тим самим --seed
 */
export function serverSeedOf(experimentSeed: string, index: number): string {
  return createHash('sha256')
    .update(`${experimentSeed}:${index}`)
    .digest('hex');
}

/** count операцій: для кожного server_seed – nonce 0, 1, 2, … підряд (09 §9) */
export function* operationStreams(
  experimentSeed: string,
  count: number,
): Generator<NumberStream> {
  for (let index = 0; index * OPERATIONS_PER_SEED < count; index++) {
    const serverSeed = serverSeedOf(experimentSeed, index);
    const clientSeed = `chi_square_${index}`;
    const nonces = Math.min(
      OPERATIONS_PER_SEED,
      count - index * OPERATIONS_PER_SEED,
    );
    for (let nonce = 0; nonce < nonces; nonce++) {
      yield new NumberStream(serverSeed, clientSeed, nonce);
    }
  }
}
