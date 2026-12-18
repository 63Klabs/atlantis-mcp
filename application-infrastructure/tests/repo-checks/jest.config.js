module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/*.test.js', '**/*.jest.mjs'],
  testPathIgnorePatterns: ['/node_modules/', '/fixtures/'],
  rootDir: '.',
  // The agent-deploy kit keeps its tests next to the kit. Jest runs them from here.
  roots: ['<rootDir>', '<rootDir>/../../../.kiro/skills/agent-deploy/tests'],
  // Kit tests live outside this package, so they resolve fast-check and js-yaml from here.
  modulePaths: ['<rootDir>/node_modules']
};
