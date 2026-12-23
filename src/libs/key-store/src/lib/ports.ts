/**
 * Порти сховища ключів: ЩО потрібно сервісам, без жодного слова про Vault, HTTP чи токени.
 *
 * Абстрактні класи, а не interface: інтерфейс після компіляції зникає, а клас лишається
 * і сам є токеном для DI NestJS: { provide: SigningPort, useClass: ... }.
 *
 * Порти розділено за правами (10 §8): core-api не отримує KeyProvisioningPort і не може
 * створити ключ, onboarding-service не отримує SeedCipherPort і не бачить seed'ів.
 *
 * Помилки всіх методів – у errors.ts
 */

/** Підпис Ed25519. Приватний ключ сховище не покидає */
export abstract class SigningPort {
  /**
   * @param keyId ключ платформи або root-ключ
   * @param hash 32 сирі байти SHA-256 канонічного JSON (02, «Канонізація»)
   * @returns base64 від 64 байтів підпису, без службового префікса Vault
   */
  abstract sign(keyId: string, hash: Uint8Array): Promise<string>;

  /**
   * Підпис багатьох хешів одним зверненням (05, крок 11; 10 §6).
   * Порядок підписів = порядок хешів. Усе або нічого: одна помилка – жодного підпису
   */
  abstract signBatch(
    keyId: string,
    hashes: readonly Uint8Array[],
  ): Promise<string[]>;
}

/** Шифрування server_seed для зберігання в БД (04, крок 4) */
export abstract class SeedCipherPort {
  /**
   * @param serverSeed 64 hex-символи в нижньому регістрі
   * @returns шифротекст. Для решти коду це непрозорий рядок: розбирати його не можна
   */
  abstract encryptSeed(serverSeed: string): Promise<string>;

  /**
   * @returns байти UTF-8 того самого 64-символьного рядка. Buffer, а не string, бо буфер
   * можна затерти: хто викликав, той після використання робить fill(0) (10 §9)
   */
  abstract decryptSeed(ciphertext: string): Promise<Buffer>;
}

/** Створення ключів платформ. Лише для onboarding-service */
export abstract class KeyProvisioningPort {
  /**
   * Створює ключ Ed25519 і повертає публічну частину: 64 hex-символи, як у CertifiedKey.
   *
   * Ідемпотентно: якщо ключ уже є, повертає його ж публічну частину. Інакше збій між
   * «ключ створено» і «сертифікат збережено в БД» назавжди заблокував би цей keyId
   */
  abstract createSigningKey(keyId: string): Promise<string>;
}

/** Стан сховища – для GET /health/ready (10 §9, 11 §9) */
export abstract class KeyStoreHealth {
  /** Чи виконає сховище наступну операцію. Винятків не кидає */
  abstract isHealthy(): Promise<boolean>;
}
