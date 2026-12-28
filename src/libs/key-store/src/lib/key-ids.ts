import { InvalidKeyStoreInputError } from './errors';

/** Root-ключ PFaaS: підписує лише сертифікати ключів платформ (02, «Root Key»; 10 §3) */
export const ROOT_SIGNING_KEY_ID = 'root_signing_key';

// platform_A_signing_key_v1 (10 §3). Набір символів обмежено, бо keyId стане частиною
// URL запиту до Vault: "platform_A/config" чи "platform_A/../root_signing_key" звернулися б
// зовсім не до того ключа
const PLATFORM_SIGNING_KEY_PATTERN =
  /^platform_[A-Za-z0-9_-]{1,64}_signing_key_v[1-9][0-9]{0,8}$/;

/** Кожна версія – окремий ключ зі своїм сертифікатом (02, «Ротація ключа») */
export function platformSigningKeyId(
  platformId: string,
  version: number,
): string {
  return `${platformId}_signing_key_v${version}`;
}

/** Чи це keyId ключа платформи (а не root-ключа, ключа шифрування чи довільного рядка) */
export function isPlatformSigningKeyId(keyId: string): boolean {
  return PLATFORM_SIGNING_KEY_PATTERN.test(keyId);
}

/** Для створення: через порт створюють лише ключі платформ, root-ключ – окрема процедура (10 §5) */
export function assertPlatformSigningKeyId(keyId: string): void {
  if (!isPlatformSigningKeyId(keyId)) {
    throw new InvalidKeyStoreInputError(
      'keyId must look like platform_<name>_signing_key_v<number>',
    );
  }
}

/** Для підпису: ключ платформи або root-ключ */
export function assertSigningKeyId(keyId: string): void {
  if (keyId !== ROOT_SIGNING_KEY_ID) {
    assertPlatformSigningKeyId(keyId);
  }
}
