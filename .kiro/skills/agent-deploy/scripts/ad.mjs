#!/usr/bin/env node
// Bootstrap and dispatcher of the agent-deploy kit (design.md Section 2, Requirements 1.4, 5.1 to 5.5, 5.8).
//
// The Shim starts this file in a cleaned environment (`env -i`). It runs these steps in order:
//   1. Check scripts/CHECKSUMS against the files on disk (exit 3 on a mismatch).
//   2. Load the Manifest and check that `kit` names this kit's major version (exit 3 on failure).
//   3. Find the operation in lib/ops.mjs and validate its arguments (exit 2 on a refusal).
//      A Stage operation then runs the Stage pre-checks (`prepareStage`): it parses its one Stage
//      file, checks STAGE_ID and the Secrets, derives the names, and checks the caller identity.
//   4. Take the lock if the operation names one (exit 1, `STOP: busy <scope>`).
//   5. Import the module and call run(ctx, args).
//   6. Map the result to an exit code. An unexpected exception prints `STOP: internal <class>`
//      with no message, because the message may hold a value, and exits 3.
//
// Exit codes: 0 ok, 1 a failed check (STOP), 2 a refused call, 3 a setup or environment error.
import { createHash } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, lstatSync, openSync, readFileSync, realpathSync, statSync, writeSync
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ArgError, validateArgs } from './lib/args.mjs';
import { AwsCallError, createAws } from './lib/aws.mjs';
import { GitCallError } from './lib/git.mjs';
import { withLock } from './lib/lock.mjs';
import { describeErrors, loadManifest } from './lib/manifest.mjs';
import { installMask } from './lib/mask.mjs';
import { UnknownTemplateError, createNaming, createStackReader, loadNamingTable } from './lib/naming.mjs';
import { chooseArgumentList, findOperation } from './lib/ops.mjs';
import {
  EXIT_OK, EXIT_REFUSED, EXIT_SETUP, EXIT_STOP, refused, stop
} from './lib/output.mjs';
import { readScanInput } from './lib/scan.mjs';
import { SecretError, createSecrets } from './lib/secrets.mjs';
import { StateError, currentRunDir } from './lib/state.mjs';
import { readStageFile, reportStageFile } from './lib/stagefile.mjs';

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const KIT_DIR = resolve(SCRIPTS_DIR, '..');

// The `local` operations that run on an invalid Manifest (Requirement 2.1, and G6 for `hook`).
const MANIFEST_EXEMPT = new Set(['preflight', 'rules', 'hook']);

const CHECKSUM_LINE = /^([0-9a-f]{64}) {2}(\S.*)$/;
const PRINTABLE_PATH = /^[A-Za-z0-9._/-]{1,200}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const CLASS_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/**
 * Step 1. Hash every file `scripts/CHECKSUMS` lists, `ad.mjs` included. This catches accidental
 * edits. It does not defend against someone who edits a file and `CHECKSUMS` together.
 *
 * @param {string} [scriptsDir] - The kit's `scripts` directory (default: the one holding this file)
 * @returns {(string|null)} The path to name in `STOP: kit checksum <path>`, or `null` when every hash matches
 * @example
 * const bad = verifyChecksums();
 * if (bad !== null) { stop(`kit checksum ${bad}`); }
 */
export function verifyChecksums(scriptsDir = SCRIPTS_DIR) {
  let text;
  try {
    text = readFileSync(join(scriptsDir, 'CHECKSUMS'), 'utf8');
  } catch {
    return 'CHECKSUMS';
  }
  const lines = text.split('\n').filter((entryLine) => entryLine !== '');
  if (lines.length === 0) {
    return 'CHECKSUMS';
  }
  const listed = new Set();
  for (const entryLine of lines) {
    const match = CHECKSUM_LINE.exec(entryLine);
    if (match === null) {
      return 'CHECKSUMS';
    }
    const [, expected, path] = match;
    // >! A path from CHECKSUMS must stay inside scripts/ and be plain text, so the file cannot
    // >! point the check at another file or put control characters into the STOP line.
    if (!PRINTABLE_PATH.test(path) || isAbsolute(path) || path.split('/').includes('..') || path === 'CHECKSUMS') {
      return 'CHECKSUMS';
    }
    listed.add(path);
    let actual;
    try {
      actual = createHash('sha256').update(readFileSync(join(scriptsDir, path))).digest('hex');
    } catch {
      return path;
    }
    if (actual !== expected) {
      return path;
    }
  }
  return listed.has('ad.mjs') ? null : 'ad.mjs';
}

function readKitVersion() {
  return readFileSync(join(SCRIPTS_DIR, 'VERSION'), 'utf8').trim();
}

function isHookCall(argv) {
  return argv[0] === 'local' && argv[1] === 'hook';
}

// >! G6: the mode of a hook that cannot trust the Manifest. A plain read of `hookMode`: only the
// >! text `enforce` makes the hook block. A missing, oversize, or unreadable file gives `observe`.
function readHookModeLenient(projectRoot) {
  try {
    const path = join(projectRoot, '.kiro', 'agent-deploy.json');
    if (statSync(path).size > 1024 * 1024) {
      return 'observe';
    }
    return JSON.parse(readFileSync(path, 'utf8'))?.hookMode === 'enforce' ? 'enforce' : 'observe';
  } catch {
    return 'observe';
  }
}

/**
 * G6: report a failure of `local hook` that happened before it could decide (a stale checksum, an
 * invalid Manifest, bad input). It appends `<utc> error <class>` to `.agent-run/hook.log` and
 * returns the exit code of the mode: 0 in `observe`, and 2 after `agent-deploy guard: kit error` in
 * `enforce`. It does not import a kit file, because the failure may be a stale checksum.
 *
 * >! The log is written only when `.agent-run/` already exists as a real directory. That directory
 * >! is created by the kit after `git check-ignore` confirmed it is ignored, so this path never
 * >! creates an unignored folder. The line holds a fixed word and a class name, never a value.
 *
 * @param {string} projectRoot - The project root
 * @param {string} errorClass - A class name or short label (anything else is logged as `Error`)
 * @returns {number} The exit code, 0 or 2
 * @example
 * const code = reportHookKitError('/work/project', 'checksum');
 */
export function reportHookKitError(projectRoot, errorClass) {
  const label = typeof errorClass === 'string' && CLASS_NAME.test(errorClass) ? errorClass : 'Error';
  try {
    const dir = join(projectRoot, '.agent-run');
    if (lstatSync(dir).isDirectory()) {
      const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      const fd = openSync(
        join(dir, 'hook.log'),
        constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
        0o600
      );
      try {
        fchmodSync(fd, 0o600);
        writeSync(fd, `${stamp} error ${label}\n`);
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    // The log is a record for the owner. A failure to write it does not change the exit code.
  }
  if (readHookModeLenient(projectRoot) === 'enforce') {
    process.stderr.write('agent-deploy guard: kit error\n');
    return EXIT_REFUSED;
  }
  return EXIT_OK;
}

// G1: the Shim passes the NAMES (never the values) of the environment it inherited.
function parseParentEnvNames(text) {
  if (typeof text !== 'string') {
    return [];
  }
  return text.split(' ').filter((name) => ENV_NAME.test(name));
}

// Print the failing Manifest pointers and the major mismatch, as `STOP` lines.
function printManifestFailure(boot) {
  boot.manifestErrors.forEach((entryLine) => stop(entryLine));
  if (boot.majorMismatch !== null) {
    stop(boot.majorMismatch);
  }
}

function isManifestFailure(boot) {
  return boot.manifestErrors.length > 0 || boot.majorMismatch !== null;
}

// Step 2: load the Manifest and compare `kit` with the major version in VERSION.
function bootstrapManifest(projectRoot, kitVersion) {
  const loaded = loadManifest({ projectRoot });
  const boot = { manifest: loaded.manifest, manifestErrors: [], majorMismatch: null };
  if (!loaded.ok) {
    boot.manifestErrors = describeErrors(loaded.errors);
    return boot;
  }
  const major = kitVersion.split('.')[0];
  if (loaded.manifest.kit !== `agent-deploy@${major}`) {
    // The `kit` value matched the schema pattern `agent-deploy@<n>`, so it holds no free text.
    boot.majorMismatch = `kit major mismatch (manifest ${loaded.manifest.kit}, kit agent-deploy@${major})`;
  }
  return boot;
}

// The first-argument rule (Requirement 5.1): `local`, `__scan` (from the commit gate), `__preflight`
// (from `local preflight`), or a Stage.
function classify(argv, manifest) {
  const first = argv[0];
  if (first === 'local') {
    return { scope: 'local', stageName: null, opName: argv[1], values: argv.slice(2) };
  }
  if (first === '__scan' || first === '__preflight') {
    return { scope: 'internal', stageName: argv[1], opName: first, values: argv.slice(2) };
  }
  if (manifest !== null && manifest.hasStage(first)) {
    return { scope: 'stage', stageName: first, opName: argv[1], values: argv.slice(2) };
  }
  return null;
}

// >! Validate every argument against its pattern before any use (Requirement 5.4). The refusal
// >! names the position and type, never the argument.
function validateOperationArgs(operation, values, manifest, projectRoot) {
  const ctx = { manifest: manifest?.view() ?? {}, projectRoot };
  if (operation.args.includes('msgFile')) {
    try {
      ctx.runStateDir = currentRunDir(projectRoot);
    } catch {
      ctx.runStateDir = undefined;
    }
  }
  if (operation.variadic) {
    // The words after `args` belong to an Extension, which checks them against its own `args`.
    const parsed = validateArgs(operation.args, values.slice(0, operation.args.length), ctx);
    return [...parsed, ...values.slice(operation.args.length)];
  }
  return validateArgs(chooseArgumentList(operation, values.length), values, ctx);
}

// The Stage file variable each Naming identifier letter stands for (for `STOP` texts only).
const ID_VARIABLES = Object.freeze({
  P: 'PREFIX', J: 'PROJECT_ID', S: 'STAGE_ID', R: 'REGION', A: 'ACCOUNT_ID'
});
const INVALID_ID_MESSAGE = /^invalid identifier ([PJSRA])$/;

// >! The checks of Requirement 5.3 that need no AWS call. Each failure names the check, never a
// >! value; a Secret name is a variable name, which is not a value.
function staticStageChecks({ manifest, stageName, identifiers, references }) {
  const stops = [];
  const { matches, forbidden } = manifest.checkStageId(stageName, identifiers.get('STAGE_ID'));
  if (!matches) {
    stops.push('STAGE_ID does not match the stage pattern');
  }
  if (forbidden) {
    stops.push('STAGE_ID matches a forbidden stage id pattern');
  }
  for (const name of references.keys()) {
    // A Secret the Manifest assigns to other Stages only must not be defined in this Stage's file.
    if (!manifest.variableStages(name).includes(stageName)) {
      stops.push(`${name} is assigned to another stage`);
    }
  }
  return stops;
}

// Derive the names (Requirement 6) before the masker and any AWS call need them. A malformed
// identifier or an unknown template is a failed check, and the text holds no value.
function deriveNames(manifest, identifiers, describeStack) {
  try {
    return {
      ok: true,
      naming: createNaming({
        table: loadNamingTable(),
        templates: manifest.templates,
        names: manifest.names,
        endpoints: manifest.endpoints,
        ids: {
          P: identifiers.get('PREFIX'),
          J: identifiers.get('PROJECT_ID'),
          S: identifiers.get('STAGE_ID'),
          R: identifiers.get('REGION'),
          A: identifiers.get('ACCOUNT_ID')
        },
        describeStack
      })
    };
  } catch (error) {
    if (error instanceof UnknownTemplateError) {
      stop(error.message);
      return { ok: false };
    }
    if (error instanceof RangeError) {
      const match = INVALID_ID_MESSAGE.exec(error.message);
      stop(match === null ? 'names could not be derived' : `${ID_VARIABLES[match[1]]} is not a valid identifier`);
      return { ok: false };
    }
    throw error;
  }
}

/**
 * The Stage pre-checks (Requirements 5.2 and 5.3). For one Stage operation it:
 *
 * 1. parses only that Stage's file;
 * 2. checks, with no AWS call, that `STAGE_ID` matches the Stage's pattern and no
 *    `forbiddenStageIds` pattern, and that no Secret assigned only to another Stage is defined;
 * 3. derives the names, then registers the Derived names and the Stage values with the masker;
 * 4. checks that `sts get-caller-identity` returns `ACCOUNT_ID`, the one AWS call before the operation.
 *
 * A failed check prints `STOP: <check>` and returns `ok: false`, and the caller exits with 1. A
 * check that finds a problem before step 4 makes no AWS call at all. A failure of the identity call
 * itself prints the AWS layer's `STOP` through the caller's error handling, with that layer's exit code.
 *
 * @param {{manifest: Object, projectRoot: string, stageName: string, awsOptions?: Object, describeStack?: function(string, string): Promise<(Object|null)>}} input - The
 *   Manifest, project root, and Stage name. `awsOptions` is merged into the pre-check's `createAws`
 *   options (tests only: `execFileFn`, `sleep`). `describeStack` is the Lookup's stack reader, handed
 *   to the Derived names (`main` supplies it once the operation's AWS layer exists)
 * @returns {Promise<({ok: true, stage: Object, naming: Object}|{ok: false})>} The Stage's parsed values and
 *   Derived names, or `ok: false` after the `STOP` lines were printed
 * @throws {AwsCallError} When the identity call fails to run (for example an expired token)
 * @example
 * const prepared = await prepareStage({ manifest, projectRoot, stageName: 'test' });
 */
export async function prepareStage({ manifest, projectRoot, stageName, awsOptions = {}, describeStack }) {
  // >! Only this Stage's file is parsed. No other Stage file is opened by a Stage operation.
  const result = readStageFile({ manifest, stageName, projectRoot });
  if (!reportStageFile(result)) {
    return { ok: false };
  }
  const { identifiers, references, overrides } = result;

  const stops = staticStageChecks({ manifest, stageName, identifiers, references });
  if (stops.length > 0) {
    stops.forEach((text) => stop(text));
    return { ok: false };
  }

  const derived = deriveNames(manifest, identifiers, describeStack);
  if (!derived.ok) {
    return { ok: false };
  }
  const { naming } = derived;

  // Masking is set up before the first AWS call, so nothing the calls cause can print a raw value.
  const mask = installMask({ derived: naming.entries });
  for (const [name, value] of identifiers) {
    mask.addValue(name, value);
  }
  for (const [name, value] of overrides) {
    mask.addValue(name, value);
  }

  let precheck;
  try {
    precheck = createAws({
      operation: null,
      profile: identifiers.get('PROFILE'),
      region: identifiers.get('REGION'),
      ...awsOptions
    });
  } catch (error) {
    if (error instanceof TypeError) {
      // The TypeError message names the variable and never its value.
      stop(error.message);
      return { ok: false };
    }
    throw error;
  }
  // >! The one AWS call before the operation: the profile must belong to ACCOUNT_ID. Neither
  // >! account is printed.
  const account = await precheck.call('core', 'sts', 'get-caller-identity', [], { query: 'Account' });
  if (typeof account !== 'string' || account !== identifiers.get('ACCOUNT_ID')) {
    stop('caller identity does not match ACCOUNT_ID');
    return { ok: false };
  }

  return {
    ok: true,
    naming,
    stage: {
      ...manifest.stage(stageName),
      identifiers,
      references,
      overrides
    }
  };
}

function exitCodeOf(value) {
  if (value === undefined) {
    return EXIT_OK;
  }
  return Number.isInteger(value) && value >= EXIT_OK && value <= EXIT_SETUP ? value : EXIT_SETUP;
}

function errorClassName(error) {
  const name = error?.constructor?.name;
  return typeof name === 'string' && CLASS_NAME.test(name) ? name : 'Error';
}

// Step 6 for an exception: the class name only, never the message.
function reportInternal(error) {
  if (error instanceof StateError) {
    stop(error.message);
    return error.exitCode;
  }
  if (error instanceof AwsCallError || error instanceof SecretError || error instanceof GitCallError) {
    // `stopText` holds the service, operation, and AWS error code, the Secret name, or the git
    // verb, only (design.md "Error Handling").
    stop(error.stopText);
    return error.exitCode;
  }
  stop(`internal ${errorClassName(error)}`);
  return EXIT_SETUP;
}

/**
 * Run the kit for one command line.
 *
 * @param {Array<string>} argv - The arguments after `ad.mjs`
 * @param {Object.<string, (string|undefined)>} [env=process.env] - The environment the Shim set
 * @returns {Promise<number>} The exit code, 0 to 3
 * @example
 * const code = await main(['local', 'refs']);
 */
export async function main(argv, env = process.env) {
  try {
    // The fixed masking patterns apply from the first line; Stage values are added later.
    installMask({});
    const projectRoot = env.AD_PROJECT_ROOT;
    if (typeof projectRoot !== 'string' || !isAbsolute(projectRoot)) {
      stop('AD_PROJECT_ROOT is not set (run the kit through the Shim)');
      return EXIT_SETUP;
    }

    // Step 1.
    const badChecksum = verifyChecksums();
    if (badChecksum !== null) {
      if (isHookCall(argv)) {
        // G6: the hook logs the failure and exits as its mode says.
        return reportHookKitError(projectRoot, 'checksum');
      }
      stop(`kit checksum ${badChecksum}`);
      return EXIT_SETUP;
    }

    // Step 2.
    const kitVersion = readKitVersion();
    const boot = bootstrapManifest(projectRoot, kitVersion);
    const exempt = argv[0] === 'local' && MANIFEST_EXEMPT.has(argv[1]);
    if (isManifestFailure(boot) && !exempt) {
      printManifestFailure(boot);
      return EXIT_SETUP;
    }

    // Step 3.
    const command = classify(argv, boot.manifest);
    if (command === null) {
      refused('first argument: expected local or a stage');
      return EXIT_REFUSED;
    }
    const operation = typeof command.opName === 'string' ? findOperation(command.scope, command.opName) : null;
    if (operation === null) {
      refused('unknown operation');
      return EXIT_REFUSED;
    }
    if (command.scope === 'internal') {
      // >! `__scan` and `__preflight` are children of `local commit` and `local preflight`. A
      // >! top-level call has no AD_INTERNAL token.
      if (typeof env.AD_INTERNAL !== 'string' || env.AD_INTERNAL === '' || !boot.manifest.hasStage(command.stageName)) {
        refused('internal operation');
        return EXIT_REFUSED;
      }
    }
    if (operation.module !== 'local' && operation.module !== 'core' && !boot.manifest.hasModule(operation.module)) {
      refused(`module ${operation.module} is not enabled`);
      return EXIT_REFUSED;
    }
    let args;
    try {
      args = validateOperationArgs(operation, command.values, boot.manifest, projectRoot);
    } catch (error) {
      if (error instanceof ArgError) {
        refused(error.message);
        return EXIT_REFUSED;
      }
      throw error;
    }

    const ctx = {
      op: operation,
      scope: command.scope,
      stageName: command.stageName,
      projectRoot,
      kitDir: KIT_DIR,
      kitVersion,
      manifest: boot.manifest,
      bootstrap: { manifestErrors: boot.manifestErrors, majorMismatch: boot.majorMismatch },
      stage: null,
      naming: null,
      aws: null,
      withSecret: null,
      scanInput: null,
      // G1: only `local preflight` reads the names of the Shim's inherited environment.
      parentEnvNames: operation.scope === 'local' && operation.name === 'preflight'
        ? parseParentEnvNames(env.AD_PARENT_ENV_NAMES)
        : null,
      // G6: only `local hook` reports a kit error through the log and its mode.
      reportKitError: isHookCall(argv) ? (errorClass) => reportHookKitError(projectRoot, errorClass) : null
    };

    if (command.scope === 'internal' && operation.name === '__scan') {
      // >! The payload and its token are read before any Stage file is opened. The token on stdin
      // >! must equal AD_INTERNAL, which only the commit gate sets (the Shim's `env -i` drops it).
      const input = await readScanInput(process.stdin, env.AD_INTERNAL);
      if (input.status === 'refused') {
        refused('internal operation');
        return EXIT_REFUSED;
      }
      if (input.status === 'invalid') {
        stop('scan input is not valid');
        return EXIT_STOP;
      }
      ctx.scanInput = input.value;
    }

    // Stage pre-checks (Requirements 5.2, 5.3). The commit gate's `__scan` child loads its one
    // Stage the same way a Stage operation does.
    if (command.scope === 'stage' || command.scope === 'internal') {
      // The Lookups' stack reader needs the operation's AWS layer, which exists only after the
      // pre-checks. The holder is filled below, before the operation can ask for a Lookup.
      const stackReader = { aws: null };
      const prepared = await prepareStage({
        manifest: boot.manifest,
        projectRoot,
        stageName: command.stageName,
        describeStack: (kind, stackName) => {
          if (stackReader.aws === null) {
            throw new TypeError('stack reader used before the AWS layer exists');
          }
          return createStackReader(stackReader.aws)(kind, stackName);
        }
      });
      if (!prepared.ok) {
        return EXIT_STOP;
      }
      ctx.stage = prepared.stage;
      // Derived names for this Stage. A Lookup is lazy: it reads its stack through the stack
      // reader, which makes one `describe-stacks` call per stack kind under the `core` allowlist.
      ctx.naming = prepared.naming;
      // The AWS layer for this operation and Stage (task 2.1). The pre-checks above used
      // `createAws({ operation: null, ... })`.
      try {
        ctx.aws = createAws({
          operation,
          profile: prepared.stage.identifiers.get('PROFILE'),
          region: prepared.stage.identifiers.get('REGION')
        });
        stackReader.aws = ctx.aws;
        // >! A Secret is read only through withSecret: no cache, and masked only while held.
        ctx.withSecret = createSecrets({
          aws: ctx.aws, references: prepared.stage.references, ssmRoots: boot.manifest.ssmRoots
        }).withSecret;
      } catch (error) {
        if (error instanceof TypeError) {
          // The TypeError message names the variable and never its value.
          stop(error.message);
          return EXIT_STOP;
        }
        throw error;
      }
    }

    // Steps 4 and 5.
    const execute = async () => {
      const mod = await import(pathToFileURL(join(SCRIPTS_DIR, 'modules', `${operation.module}.mjs`)).href);
      return exitCodeOf(await mod.run(ctx, args));
    };
    if (operation.lock === null) {
      return await execute();
    }
    const scope = operation.lock === 'local' ? 'local' : command.stageName;
    const label = command.scope === 'local' ? `local ${operation.name}` : `${command.stageName} ${operation.name}`;
    return await withLock(projectRoot, scope, label, execute);
  } catch (error) {
    // Step 6. A `local hook` call that fails here (for example its script did not load) follows G6.
    if (isHookCall(argv) && typeof env.AD_PROJECT_ROOT === 'string' && isAbsolute(env.AD_PROJECT_ROOT)) {
      return reportHookKitError(env.AD_PROJECT_ROOT, errorClassName(error));
    }
    return reportInternal(error);
  }
}

function flush(stream) {
  return new Promise((done) => stream.write('', done));
}

// Run only when started as a program, so tests can import verifyChecksums and main.
if (process.argv[1] !== undefined && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const code = await main(process.argv.slice(2));
  await flush(process.stdout);
  await flush(process.stderr);
  process.exit(code);
}
