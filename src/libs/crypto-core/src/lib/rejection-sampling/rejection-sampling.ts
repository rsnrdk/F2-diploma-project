import {
  type NumberStream,
  type StreamChunk,
} from '../number-stream/number-stream';

// Кількість різних значень uint32 (0 … 2^32 - 1)
const UINT32_VALUES = 2 ** 32;

/** Число в діапазоні 0 … range - 1 і позиція чанка, з якого його взято (05: поля для аудиту) */
export interface UniformResult {
  /** Від 0 до range - 1, кожне значення рівноймовірне */
  readonly value: number;
  /** Блок прийнятого чанка */
  readonly round: number;
  /** Зсув прийнятого чанка в блоці, в байтах */
  readonly offset: number;
}

/**
 * Рівномірне число 0 … range - 1 з потоку за 09 §5–6 (rejection sampling).
 * Відкинуті чанки теж витрачаються, тож наступний виклик продовжує потік з наступного чанка (08 §10).
 * range = 1 дозволено: це останній крок Shuffle, повертає 0, але чанк однаково витрачається (09 §6).
 */
export function uniform(stream: NumberStream, range: number): UniformResult {
  // Перевіряємо до next(): некоректний range не повинен "з'їсти" чанк
  if (!Number.isInteger(range) || range < 1 || range > UINT32_VALUES) {
    throw new RangeError('range must be an integer from 1 to 2^32');
  }

  // Найбільше кратне range, що вміщується в 2^32. Усі числа < 2^53, тож обчислення точні
  const maxValid = Math.floor(UINT32_VALUES / range) * range;

  // Беремо чанки, поки вони потрапляють у "зайвий" хвіст [maxValid, 2^32)
  let chunk: StreamChunk;
  do {
    chunk = stream.next();
  } while (chunk.value >= maxValid);

  return {
    value: chunk.value % range,
    round: chunk.round,
    offset: chunk.offset,
  };
}
