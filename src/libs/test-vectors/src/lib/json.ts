/**
 * Будь-яке JSON-значення. Те саме, що JsonValue у crypto-core, але оголошене тут:
 * вектори – еталон, тому вони не залежать від реалізації, яку перевіряють
 */
export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };

/** JSON-об'єкт: конфігурація моделі, rollParams, outcome */
export type JsonRecord = { [key: string]: Json };
