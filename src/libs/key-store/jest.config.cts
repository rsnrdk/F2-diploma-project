module.exports = {
  displayName: 'key-store',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // Тести перевіряють підписи через crypto-core, а @noble і @scure – ESM-пакети
  transformIgnorePatterns: ['node_modules/(?!@noble/|@scure/)'],
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/libs/key-store',
};
