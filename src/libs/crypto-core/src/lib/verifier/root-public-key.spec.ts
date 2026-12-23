import { bytesToHex } from '@noble/hashes/utils.js';
import { parseRootPublicKey, rootPublicKey } from './root-public-key';

// RFC 8032 §7.1, TEST 1. Те саме значення – у jest.config.cts і vitest.browser.config.mts
const KEY = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';

describe('rootPublicKey', () => {
  it('ключ із налаштувань: у Node – зі змінної, у браузері – вшитий збірником', () => {
    expect(bytesToHex(rootPublicKey())).toBe(KEY);
  });
});

describe('parseRootPublicKey', () => {
  it('64 hex-символи → 32 байти', () => {
    expect(parseRootPublicKey(KEY)).toHaveLength(32);
  });

  it.each<[string, string | undefined]>([
    ['змінну не задано', undefined],
    ['порожній рядок', ''],
    ['base64, як віддає Vault', '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='],
    ['на байт коротший', KEY.slice(2)],
    ['на байт довший', `${KEY}00`],
    ['зайвий пробіл', `${KEY} `],
    ['не точка кривої', 'ff'.repeat(32)],
  ])('%s – помилка з назвою змінної', (_, text) => {
    expect(() => parseRootPublicKey(text)).toThrow('PFAAS_ROOT_PUBLIC_KEY');
  });
});
