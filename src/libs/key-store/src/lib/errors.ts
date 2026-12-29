/**
 * Сховище ключів недоступне: таймаут, обрив, Vault «запечатаний».
 * Тимчасова проблема → 503 VAULT_UNAVAILABLE, запит можна повторити (10 §9, 11 §6)
 */
export class KeyStoreUnavailableError extends Error {
  override readonly name = 'KeyStoreUnavailableError';
}

/** Ключа з таким keyId у сховищі немає. Повтор не допоможе */
export class KeyNotFoundError extends Error {
  override readonly name = 'KeyNotFoundError';
}

/**
 * Шифротекст seed'а пошкоджено або зашифровано іншим ключем.
 * Повтор не допоможе: це порушена цілісність даних → 500 INTEGRITY_ERROR (06, крок 5)
 */
export class SeedDecryptionError extends Error {
  override readonly name = 'SeedDecryptionError';
}

/**
 * Код PFaaS викликав порт із неправильними даними (напр. hex-рядок замість 32 байтів).
 * Це помилка програміста, а не користувача. Самих даних у повідомленні немає: там міг бути seed
 */
export class InvalidKeyStoreInputError extends Error {
  override readonly name = 'InvalidKeyStoreInputError';
}
