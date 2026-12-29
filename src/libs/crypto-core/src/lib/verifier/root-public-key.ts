import { ed25519 } from '@noble/curves/ed25519.js';
import { decodeHex } from './signature-verifier';

// Єдине звернення до process у crypto-core. У браузері process немає: збірник верифікатора
// замінює весь вираз process.env.PFAAS_ROOT_PUBLIC_KEY на сам ключ (README, «Root-ключ»)
declare const process: {
  readonly env: { readonly PFAAS_ROOT_PUBLIC_KEY?: string };
};

/**
 * Якір довіри: публічний root-ключ PFaaS, 32 байти (07 §2). Вшитий у верифікатор під час
 * збірки, серверні застосунки читають змінну оточення.
 *
 * Не можна замінити запитом до API: зламаний сервер віддав би свій ключ разом зі своїми
 * сертифікатами
 */
export function rootPublicKey(): Uint8Array {
  return parseRootPublicKey(process.env.PFAAS_ROOT_PUBLIC_KEY);
}

/**
 * Помилка, а не null: з неправильним root-ключем кожна чесна операція отримала б FAILED,
 * і помилка налаштування виглядала б як обман
 */
export function parseRootPublicKey(hex: string | undefined): Uint8Array {
  const key = decodeHex(hex ?? '');
  if (key === null || !ed25519.utils.isValidPublicKey(key, false)) {
    throw new Error(
      'PFAAS_ROOT_PUBLIC_KEY must be an Ed25519 public key, 64 hex characters',
    );
  }
  return key;
}
