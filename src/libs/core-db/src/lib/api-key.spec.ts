import { generateApiKey, hashApiKey } from './api-key';

describe('API-ключ', () => {
  it('має префікс і 43 символи base64url (32 байти), щоразу інший', () => {
    const keys = Array.from({ length: 1000 }, generateApiKey);

    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key).toMatch(/^pfaas_[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(key.slice(6), 'base64url')).toHaveLength(32);
    }
  });

  it('хеш – SHA-256 усього ключа разом із префіксом', () => {
    // Пораховано окремо: printf 'pfaas_AAA…A' | sha256sum
    expect(hashApiKey(`pfaas_${'A'.repeat(43)}`)).toBe(
      '944006411da8d7ca7a5ffe4c22dbb4f42fbfb065a72dcaf4f388d4531c2b704d',
    );
  });

  it.each([
    ['порожній рядок', ''],
    ['без префікса', 'A'.repeat(43)],
    ['інший префікс', `other_${'A'.repeat(43)}`],
    ['на символ коротший', `pfaas_${'A'.repeat(42)}`],
    ['на символ довший', `pfaas_${'A'.repeat(44)}`],
    ['символ поза base64url', `pfaas_${'A'.repeat(42)}+`],
    ['перенос рядка в кінці', `pfaas_${'A'.repeat(43)}\n`],
    ['пробіл на початку', ` pfaas_${'A'.repeat(43)}`],
  ])('не ключ – null: %s', (_, text) => {
    expect(hashApiKey(text)).toBeNull();
  });
});
