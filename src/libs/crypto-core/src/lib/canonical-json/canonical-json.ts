/** Значення, яке можна записати в JSON. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

// Половинка сурогатної пари без другої половини (категорія Unicode Cs).
// З прапорцем u правильна пара (напр. емодзі) – один символ, тому шаблон
// знаходить лише «самотні» половинки
const LONE_SURROGATE = /\p{Cs}/u;

/** Значення не можна канонізувати: його немає в JSON або воно порушує RFC 8785. */
export class CanonicalJsonError extends Error {
  override readonly name = 'CanonicalJsonError';
}

/** Канонічний рядок JSON за RFC 8785. Кидає CanonicalJsonError на некоректних даних.*/
export function canonicalJson(value: JsonValue): string {
  return serialize(value, '$');
}

function serialize(value: unknown, path: string): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return serializeNumber(value, path);
  if (typeof value === 'string') return serializeString(value, path);
  if (Array.isArray(value)) return serializeArray(value, path);
  if (typeof value === 'object') {
    if (isPlainObject(value)) return serializeObject(value, path);
    throw new CanonicalJsonError(
      `${path}: only plain objects and arrays are allowed`,
    );
  }

  throw new CanonicalJsonError(`${path}: ${typeof value} is not a JSON value`);
}

function serializeNumber(value: number, path: string): string {
  if (!Number.isFinite(value)) {
    throw new CanonicalJsonError(`${path}: NaN and Infinity are not allowed`);
  }
  return JSON.stringify(value);
}

function serializeString(value: string, path: string): string {
  if (LONE_SURROGATE.test(value)) {
    throw new CanonicalJsonError(
      `${path}: string contains a lone surrogate value`,
    );
  }
  return JSON.stringify(value);
}

function serializeArray(items: readonly unknown[], path: string): string {
  const parts = Array.from(items, (item, index) =>
    serialize(item, `${path}[${index}]`),
  );
  return `[${parts.join(',')}]`;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serializeObject(
  object: Record<string, unknown>,
  path: string,
): string {
  const keys = Object.keys(object).sort();
  const members = keys.map((key) => {
    const keyPath = `${path}.${key}`;
    return `${serializeString(key, keyPath)}:${serialize(object[key], keyPath)}`;
  });
  return `{${members.join(',')}}`;
}
