# Code style and lint

> For developers who change code in a Lambda function or layer under `application-infrastructure/src/lambda/`. Explains the style rules, how to run lint, and the lint gate in the Build stage.

The ESLint config in each Lambda package (`eslint.config.js`) is the style definition. There is no Prettier. All 8 packages (`auth-function`, `read-function`, `doc-indexer`, `cleanup-function`, `s3-vectors-provisioner`, and the `doc-ai-common`, `tier-common`, and `search-common` layers) pass `npm run lint` with no errors and no warnings, and the build keeps it that way.

## Style

- 2-space indentation, with `case` indented one level inside `switch` (`SwitchCase: 1`). No tabs.
- Single quotes (double quotes are allowed to avoid escaping a single quote), and semicolons.
- `1tbs` brace style, and braces on every block (`curly: all`), including one-line `if` bodies.
- `const` unless the variable is reassigned (`prefer-const`), and no `var`.
- Strict equality (`===`, `!==`). The one allowance is a comparison with `null`: `value == null` and `value != null` are allowed and match both `null` and `undefined`. Every other loose comparison is an error.
- No trailing spaces, at most one blank line in a row, no blank line at the end of a file, and a final newline.

The rules apply to `.js`, `.mjs`, and `.cjs` files. `.mjs` files are parsed as ES modules and `.cjs` files as CommonJS, whatever the package's `.js` setting is. Test globals (`describe`, `it`, `expect`, `jest`, and the hooks) are defined for `*.test.js`, `*.jest.mjs`, and any `.js` or `.mjs` file under a `tests/` directory.

## Editor settings

The repository root has an `.editorconfig` that sets 2-space indentation, LF line endings, UTF-8, trimmed trailing whitespace, and a final newline. It covers JavaScript files only (`*.js`, `*.mjs`, `*.cjs`). Markdown and YAML files are not affected, so Markdown hard line breaks (two trailing spaces) are kept.

## Running lint

Run lint from the package directory, after installing its dev dependencies:

```bash
# Check one package (exits non-zero on any error or warning)
cd application-infrastructure/src/lambda/read-function
npm install --include=dev
npm run lint

# Apply the automatic fixes (indentation, quotes, semicolons, braces, prefer-const)
npm run lint:fix
```

`npm run lint` runs `eslint . --max-warnings 0`, so a warning fails it too. The most common warning is an unused `eslint-disable` comment, which ESLint reports when the rule it disables no longer finds anything. Remove the comment instead of keeping it.

`lint:fix` cannot fix unused variables or `console` calls. Fix those by hand (see [Logging](#logging) and [Unused variables](#unused-variables)). Do not add `eslint-disable` comments to make a finding go away.

## Build gate

The Build stage runs `npm run lint` in `tests/repo-checks`, then in every function and layer, right after the dev dependencies are installed and before that package's tests (`application-infrastructure/buildspec.yml`, `pre_build`, in both the function loop and the layer loop). A lint error or warning in any package stops the build at that package, so nothing is deployed.

Run `npm run lint` in each package you changed before you push.

Every package is linted with `eslint` and `--max-warnings 0`: the Lambda functions and layers and `tests/repo-checks` in the Build stage, and `src/static`, `tests/postdeploy-verify` (which also lints `postdeploy-scripts/*.js`), and `tests/postdeploy` in the PostDeploy stage. Inline `<script>` blocks in the HTML pages are not linted.

## Logging

API Lambdas (`read-function` and `auth-function`) log through `DebugAndLog` from `@63klabs/cache-data`, as described in [Atlantis WebApi using Node.js and cache-data](../../.kiro/steering/atlantis-webapi-node-cache-data.md). `no-console` is an error there.

`cleanup-function`, `doc-indexer`, and `s3-vectors-provisioner` have no cache-data dependency and log structured JSON through `console`, so their configs turn `no-console` off. The reason is stated in a comment at the top of each config. When you add a `console` call in one of these packages, check that it does not log a secret, a token, or a token's parameter path.

## Unused variables

`no-unused-vars` ignores names that start with `_`. Use that to keep a parameter that is part of a documented signature, and rename its JSDoc `@param` to match:

```javascript
/**
 * List all templates from S3 buckets with brown-out support.
 *
 * @param {Object} connection - Connection object
 * @param {Object} _options - Reserved for future use (not in cache key)
 * @returns {Promise<Object>} { templates: Array, errors: Array, partialData: boolean }
 */
async function list(connection, _options = {}) {
  // ...
}
```

For an error you do not use, leave out the catch binding:

```javascript
try {
  return yaml.load(content);
} catch {
  return null;
}
```

Delete other unused variables and imports. If the value comes from a call that has an effect, keep the call and drop only the variable.

## Generated files

`config/release-version.js` in each function is written by `application-infrastructure/build-scripts/write_release_version.py` before the build loops run, and it is git-ignored. It is in lint scope, so the generator must keep emitting lint-clean output. Today it writes one line:

```javascript
module.exports = { releaseVersion: '0.0.8' };
```

## Blame

The commit that converted the tab-indented files to 2 spaces changed whitespace only. It is listed in `.git-blame-ignore-revs` at the repository root. Tell git to skip it once per clone:

```bash
# Make git blame skip the commits listed in .git-blame-ignore-revs
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

The file lists only that whitespace-only commit. Commits that change tokens, such as the lint auto-fixes and hand fixes, are not listed, so they stay visible in `git blame`. A few lines, mostly blank lines that held only tabs before, stay attributed to the reindent commit because git cannot match them to a line in the earlier version.
