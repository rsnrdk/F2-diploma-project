/** Команду набрано неправильно: код виходу 2 */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

/** Сервіс відмовив або не відповів: код виходу 1 */
export class ApiError extends Error {
  override readonly name = 'ApiError';

  constructor(
    message: string,
    /** Напр. PLATFORM_EXISTS. Є не в кожної відмови */
    readonly code?: string,
  ) {
    super(message);
  }
}
