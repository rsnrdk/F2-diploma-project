// Назва не jest.config.cts навмисно: інакше Nx запускав би ці тести в цілі test,
// а їм потрібен Docker. Запуск: npx nx run core-db:test-integration
module.exports = {
  displayName: 'core-db',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.integration.spec.ts'],
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  transformIgnorePatterns: ['node_modules/(?!@noble/|@scure/)'],
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/libs/core-db',
};
