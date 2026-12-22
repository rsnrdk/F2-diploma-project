/** Платформи з таким platformId немає */
export class PlatformNotFoundError extends Error {
  override readonly name = 'PlatformNotFoundError';
}

/** У цієї платформи немає ключа з таким apiKeyId */
export class ApiKeyNotFoundError extends Error {
  override readonly name = 'ApiKeyNotFoundError';
}
