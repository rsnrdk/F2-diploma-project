/** Скільки запитів дозволено (11 §8). Абстрактний клас – щоб бути ще й токеном для DI */
export abstract class RateLimits {
  /** Запити з API-ключем: на платформу, а не на ключ – другий ключ ліміту не подвоює */
  abstract readonly platformPerSecond: number;
  /** Публічні маршрути: на IP */
  abstract readonly publicPerMinute: number;
  /** Запити з неправильним API-ключем: на IP */
  abstract readonly badKeyPerMinute: number;
}

export function rateLimitsFromEnv(): RateLimits {
  return {
    platformPerSecond: positiveInteger('RATE_LIMIT_PLATFORM_PER_SECOND', 100),
    publicPerMinute: positiveInteger('RATE_LIMIT_PUBLIC_PER_MINUTE', 60),
    badKeyPerMinute: positiveInteger('RATE_LIMIT_BAD_KEY_PER_MINUTE', 20),
  };
}

/** Одруківка в налаштуваннях зупиняє запуск, а не вимикає ліміт непомітно */
function positiveInteger(variable: string, byDefault: number): number {
  const text = process.env[variable];
  if (!text) {
    return byDefault;
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${variable} must be a positive integer, got "${text}"`);
  }
  return value;
}
