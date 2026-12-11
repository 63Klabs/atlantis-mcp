module.exports = {
  testEnvironment: 'node',
  setupFiles: ['./jest.setup.js'],
  testMatch: ['**/tests/**/*.test.js', '**/tests/**/*.jest.mjs'],
  testPathIgnorePatterns: ['/node_modules/'],
  // Keep the buildspec layer loop green until tests are added (task 1.3+).
  // Once tests exist under tests/, this flag has no effect on their execution.
  passWithNoTests: true,
  collectCoverageFrom: [
    'nodejs/**/*.js',
    '!**/node_modules/**',
    '!**/tests/**',
    '!jest.config.js',
    '!jest.setup.js',
    '!eslint.config.js'
  ]
};
