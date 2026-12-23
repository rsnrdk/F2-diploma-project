// Окремий вхід @pfaas/key-store/testing: усе це потрібне лише тестам.
// Імпортувати його з робочого коду забороняє ESLint (eslint.config.mjs у корені)
export * from './in-memory-key-store';
export * from './vault-server';
