// Тести, яким потрібен Docker. Запуск: npx nx run core-api:test-integration
module.exports = {
  displayName: 'core-api',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.integration.spec.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  // Стандартних 5 с замало: скрипти Vault у контейнері під навантаженням бувають повільні
  testTimeout: 30_000,
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/apps/core-api',
};
