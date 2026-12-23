// Root-ключ для тестів. У браузерах його вшиває vitest.browser.config.mts
process.env['PFAAS_ROOT_PUBLIC_KEY'] =
  'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';

module.exports = {
  displayName: 'crypto-core',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  transformIgnorePatterns: ['node_modules/(?!@noble/|@scure/)'],
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/libs/crypto-core',
};
