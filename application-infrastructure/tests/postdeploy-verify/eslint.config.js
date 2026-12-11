// Flat ESLint config for the post-deploy verifier package and application-infrastructure/
// postdeploy-scripts/*.js. Run by this package's `lint` script from application-infrastructure/
// with --config, because ESLint 10 does not lint files outside the directory it runs in.
const NODE_GLOBALS = {
  console: 'readonly',
  process: 'readonly',
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  exports: 'writable',
  module: 'writable',
  require: 'readonly',
  global: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  setImmediate: 'readonly',
  clearImmediate: 'readonly'
};

const JEST_GLOBALS = {
  describe: 'readonly',
  it: 'readonly',
  test: 'readonly',
  expect: 'readonly',
  beforeEach: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  afterAll: 'readonly',
  jest: 'readonly'
};

export default [
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: NODE_GLOBALS
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'error',
      'no-debugger': 'error',
      'no-alert': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      'eqeqeq': ['error', 'always', { null: 'ignore' }],
      'curly': ['error', 'all'],
      'brace-style': ['error', '1tbs'],
      'indent': ['error', 2, { SwitchCase: 1 }],
      'quotes': ['error', 'single', { avoidEscape: true }],
      'semi': ['error', 'always'],
      'no-trailing-spaces': 'error',
      'eol-last': ['error', 'always'],
      'no-multiple-empty-lines': ['error', { max: 1, maxEOF: 0 }]
    }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { sourceType: 'module' }
  },
  {
    // The post-deploy scripts are CommonJS CLI programs. Their console output is the
    // CodeBuild log that operators read, so console is allowed. Review new console calls
    // for secrets. // >!
    files: ['**/postdeploy-scripts/*.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { 'no-console': 'off' }
  },
  {
    files: ['**/*.jest.mjs', '**/helpers/**/*.mjs'],
    languageOptions: { globals: { ...NODE_GLOBALS, ...JEST_GLOBALS } },
    rules: { 'no-console': 'off' }
  }
];
