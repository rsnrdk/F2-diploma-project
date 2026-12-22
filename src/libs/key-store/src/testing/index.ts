// Окремий вхід @pfaas/key-store/testing: реалізація в пам'яті потрібна лише тестам.
// Імпортувати її з робочого коду забороняє ESLint (eslint.config.mjs у корені)
export * from './in-memory-key-store';
