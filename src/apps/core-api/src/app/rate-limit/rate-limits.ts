/**
 * Ліміти на IP (11 §8). Ліміт платформи – у базі, свій у кожної (PlatformEntity).
 * Абстрактний клас – щоб бути ще й токеном для DI
 */
export abstract class RateLimits {
  /** Публічні маршрути */
  abstract readonly publicPerMinute: number;
  /** Запити з неправильним API-ключем */
  abstract readonly badKeyPerMinute: number;
}

export function rateLimitsFromEnv(): RateLimits {
  return {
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
