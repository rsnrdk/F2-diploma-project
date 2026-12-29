const nxPreset = require('@nx/jest/preset').default;

module.exports = {
  ...nxPreset,
  // *.integration.spec.ts потребують Docker: їх запускає окрема ціль test-integration
  testPathIgnorePatterns: ['/node_modules/', '\\.integration\\.spec\\.ts$'],
};
