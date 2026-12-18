// `local preflight` (design.md Section 15, Requirement 10.2).
//
// One report, one `ok`, `WARN`, or `STOP` line per finding, in the order of Requirement 10.2:
//   1 kit checksum, kit version and Manifest        6 Guard hook file and mode
//   2 tool versions                                  7 refs
//   3 each Stage file (names only)                   8 each Stage, in child processes
//   4 the agent's own environment (G1)               9 Extensions changed since the last Run (G9)
//   5 the Rule snippet in the permission file
//
// Output rules:
//   - Lines go to stdout as `<level padded to 6><text>`. This is a report, so `WARN` and `STOP`
//     lines are on stdout and in order, not split across two streams.
//   - No line holds a Stage value or a Secret value. The checks that need a Stage's values or
//     Secrets run in child processes (`ad.mjs __preflight`, `names`, `probe`) that mask their own
//     output; the parent keeps only lines of fixed shapes. The Stage file check reads names and
//     the leading `ssm:` of a value, and nothing else is kept or printed.
//   - Exit 1 when any line is `STOP`.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GitCallError, createGit } from './git.mjs';
import { currentMask } from './mask.mjs';
import { EXIT_OK, EXIT_STOP, line } from './output.mjs';
import { collectRefs } from './refs.mjs';
import { requiredRules } from './rules.mjs';
import { writeRunSummary } from './state.mjs';
import {
  REQUIRED_IDENTIFIERS, SSM_PREFIX, checkSecretPath, isIgnoredByGit, scanStageText
} from './stagefile.mjs';
import { formatUtc } from './time.mjs';

/** The time one Stage child may run, in milliseconds. */
export const PREFLIGHT_CHILD_TIMEOUT_MS = 90000;
/** The most stdout or stderr the parent keeps from one child, in bytes. */
export const PREFLIGHT_CHILD_MAX_OUTPUT = 1024 * 1024;
/** The Guard hook file, relative to the project root (Requirement 15.1). */
export const HOOK_FILE = '.kiro/hooks/agent-deploy-guard.json';
/** The command the Guard hook file must run. */
export const HOOK_COMMAND = '.kiro/agent-deploy/ad local hook';

const MAX_PERMISSION_FILE_BYTES = 1024 * 1024;
const MAX_MISSING_LINES = 40;
const MAX_ENV_NAMES = 20;
const TOOL_TIMEOUT_MS = 10000;
const CHILD_ENV_NAMES = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AD_KIT_DIR'];
const EXTENSION_PATH = /^\.kiro\/agent-deploy\/ext\/([a-z][a-z0-9-]{1,30})\.mjs$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
const PROTOCOL_LINE = /^(ok|WARN|STOP) (account|templates|secrets|idle)(?::? (.*))?$/;
const PROBE_READ = /^([a-z0-9]+) ([a-z0-9-]+): (.{1,100})$/;
const PROBE_WRITE_DENIED = /^[a-z0-9]{1,30}:[A-Za-z0-9]{1,64}: denied$/;
const OWNER_WARNING = 'owner profile (transition mode)';
const SIMULATION_SKIPPED = 'simulation skipped';
const NAMES_LINE = /^(\S.*) (exists|missing|override matches|override differs)$/;

// The tools the kit runs (Requirement 1.5) and the oldest version of each that it needs.
const TOOLS = Object.freeze([
  { name: 'bash', pattern: /version (\d+)\.(\d+)/, minimum: [4, 4], showMinor: true },
  { name: 'node', pattern: /^v?(\d+)\.(\d+)/, minimum: [20, 0], showMinor: false },
  { name: 'aws', pattern: /aws-cli\/(\d+)\.(\d+)/, minimum: [2, 0], showMinor: false },
  { name: 'git', pattern: /git version (\d+)\.(\d+)/, minimum: [0, 0], showMinor: true },
  { name: 'curl', pattern: /^curl (\d+)\.(\d+)/, minimum: [0, 0], showMinor: true }
]);
const PYTHON_TOOL = Object.freeze({ name: 'python3', pattern: /Python (\d+)\.(\d+)/, minimum: [3, 0], showMinor: true });

/** Collects the report lines, prints each one, and remembers whether any is a `STOP`. */
class Report {
  #lines = [];
  #stops = 0;

  /**
   * @param {('ok'|'WARN'|'STOP')} level - The level
   * @param {string} text - The text after the level
   * @returns {void}
   */
  add(level, text) {
    const formatted = `${level.padEnd(6)}${text}`;
    this.#lines.push(formatted);
    this.#stops += level === 'STOP' ? 1 : 0;
    line(formatted);
  }

  /** @returns {boolean} Whether any line is `STOP` */
  get failed() {
    return this.#stops > 0;
  }

  /** @returns {Array<string>} The lines printed so far, as printed (before masking) */
  get lines() {
    return [...this.#lines];
  }
}

// ---------------------------------------------------------------------------------------------
// Check 2: tools

function defaultToolVersion(name) {
  if (name === 'node') {
    return Promise.resolve({ found: true, text: process.version });
  }
  return new Promise((resolve) => {
    // >! execFile with an argument array, a clean environment, and a timeout: no shell, no inherited secret.
    execFile(name, ['--version'], {
      timeout: TOOL_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'C.UTF-8' }
    }, (error, stdout, stderr) => {
      resolve(error ? { found: false, text: '' } : { found: true, text: `${stdout}\n${stderr}`.trim().split('\n')[0] });
    });
  });
}

async function checkTools(report, ctx, deps) {
  const tools = [...TOOLS];
  if (ctx.manifest.gate.packages.some((entry) => entry.kind === 'python-unittest')) {
    tools.push(PYTHON_TOOL);
  }
  const versionOf = deps.toolVersion ?? defaultToolVersion;
  const shown = [];
  let failed = false;
  for (const tool of tools) {
    const result = await versionOf(tool.name);
    const match = result.found ? tool.pattern.exec(result.text) : null;
    if (match === null) {
      report.add('STOP', `tools ${tool.name} ${result.found ? 'version not readable' : 'missing'}`);
      failed = true;
      continue;
    }
    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (major < tool.minimum[0] || (major === tool.minimum[0] && minor < tool.minimum[1])) {
      report.add('STOP', `tools ${tool.name} ${major}.${minor} is older than ${tool.minimum[0]}.${tool.minimum[1]}`);
      failed = true;
      continue;
    }
    shown.push(tool.showMinor ? `${tool.name} ${major}.${minor}` : `${tool.name} ${major}`);
  }
  if (!failed) {
    report.add('ok', `tools ${shown.join(' ')}`);
  }
  // The Kiro version cannot be read reliably from a shell, and running its launcher is not worth the risk.
  report.add('ok', 'kiro version not read');
}

// ---------------------------------------------------------------------------------------------
// Check 3: Stage files (names only)

function stageFileFindings(ctx, stageName) {
  const { manifest, projectRoot } = ctx;
  const file = manifest.stage(stageName).file;
  const findings = [];
  const path = join(projectRoot, file);
  let stats;
  try {
    stats = statSync(path);
  } catch {
    return { file, findings: [{ level: 'STOP', text: `${file} not found` }], usable: false };
  }
  if (!stats.isFile()) {
    return { file, findings: [{ level: 'STOP', text: `${file} is not a regular file` }], usable: false };
  }
  const mode = (stats.mode & 0o777).toString(8).padStart(4, '0');
  if ((stats.mode & 0o077) !== 0) {
    return { file, findings: [{ level: 'STOP', text: `${file} mode ${mode} allows group or other access` }], usable: false };
  }
  if (!isIgnoredByGit(projectRoot, file)) {
    return { file, findings: [{ level: 'STOP', text: `${file} is not ignored by git` }], usable: false };
  }
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { file, findings: [{ level: 'STOP', text: `${file} could not be read` }], usable: false };
  }
  const { assignments, badLines } = scanStageText(text);
  if (badLines.length > 0) {
    return {
      file,
      findings: badLines.map((lineNumber) => ({ level: 'STOP', text: `${file} line ${lineNumber} is not allowed` })),
      usable: false
    };
  }
  // >! Only names, and whether a value starts with `ssm:`, are used from here on. A value is
  // >! never kept in a finding.
  const defined = new Set();
  for (const { name, value } of assignments) {
    defined.add(name);
    const variable = Object.hasOwn(manifest.variables, name) ? manifest.variables[name] : undefined;
    const cls = REQUIRED_IDENTIFIERS.includes(name) ? 'identifier' : variable?.class;
    if (cls === 'secret' || cls === 'pii') {
      if (!manifest.variableStages(name).includes(stageName)) {
        findings.push({ level: 'STOP', text: `${file} ${name} is assigned to another stage` });
      } else if (!value.startsWith(SSM_PREFIX)) {
        findings.push({ level: 'WARN', text: `${file} ${name} not an ssm: reference` });
      } else if (!checkSecretPath(value.slice(SSM_PREFIX.length), manifest.ssmRoots)) {
        findings.push({ level: 'STOP', text: `${file} ${name} is not an allowed SSM path` });
      }
    } else if (cls !== 'identifier') {
      if (manifest.overrides.includes(name)) {
        findings.push({ level: 'WARN', text: `${file} override ${name} is still defined` });
      } else {
        findings.push({ level: 'WARN', text: `${file} ${name} unknown name` });
      }
    }
  }
  for (const name of Object.keys(manifest.variables)) {
    if (!defined.has(name) && manifest.variableStages(name).includes(stageName) && !REQUIRED_IDENTIFIERS.includes(name)) {
      findings.push({ level: 'WARN', text: `${file} ${name} not defined` });
    }
  }
  for (const name of REQUIRED_IDENTIFIERS) {
    if (!defined.has(name)) {
      findings.push({ level: 'STOP', text: `${file} ${name} is not defined` });
    }
  }
  return { file, mode, findings, usable: !findings.some((finding) => finding.level === 'STOP') };
}

function checkStageFiles(report, ctx) {
  const usable = new Map();
  for (const stageName of ctx.manifest.stageNames()) {
    const result = stageFileFindings(ctx, stageName);
    usable.set(stageName, result.usable);
    if (result.usable) {
      report.add('ok', `${result.file} mode ${result.mode} ignored names match`);
    }
    result.findings.forEach((finding) => report.add(finding.level, finding.text));
  }
  return usable;
}

// ---------------------------------------------------------------------------------------------
// Check 4: the agent's own environment (G1)

function checkAgentEnvironment(report, ctx) {
  if (ctx.parentEnvNames === null || ctx.parentEnvNames === undefined) {
    report.add('WARN', 'agent environment not checked (run through the Shim)');
    return;
  }
  const watched = new Set([...Object.keys(ctx.manifest.variables), ...ctx.manifest.overrides]);
  const held = ctx.parentEnvNames.filter((name) => watched.has(name));
  if (held.length === 0) {
    report.add('ok', 'agent environment holds no manifest variable');
    return;
  }
  held.slice(0, MAX_ENV_NAMES).forEach((name) => report.add('STOP', `agent environment holds ${name}`));
}

// ---------------------------------------------------------------------------------------------
// Check 5: the Rule snippet in the workspace permission file (read only)

function unquote(text) {
  const trimmed = text.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/**
 * Read the rules of a Kiro permission file (`rules:` list of `capability`, `effect`, and a
 * `match:` list). It reads the block style Kiro writes and does not evaluate anything. A `match`
 * written as a flow list (`[a, b]`) is not read.
 *
 * @param {string} text - The YAML text
 * @returns {Array<{capability: string, effect: string, matches: Array<string>}>} The rules, in file order
 * @example
 * parsePermissionRules('rules:\n  - capability: shell\n    effect: allow\n    match:\n      - env\n');
 * // [{ capability: 'shell', effect: 'allow', matches: ['env'] }]
 */
export function parsePermissionRules(text) {
  const rules = [];
  let current = null;
  let inMatch = false;
  let ruleIndent = null;
  const setKey = (key, value) => {
    if (key === 'match') {
      inMatch = true;
      return;
    }
    inMatch = false;
    current[key] = unquote(value);
  };
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trim().startsWith('#')) {
      continue;
    }
    const start = /^(\s*)-\s+(capability|effect|match):(.*)$/.exec(raw);
    if (start !== null && (ruleIndent === null || start[1].length === ruleIndent)) {
      ruleIndent = start[1].length;
      current = { capability: '', effect: '', matches: [] };
      rules.push(current);
      setKey(start[2], start[3]);
      continue;
    }
    const key = /^\s+(capability|effect|match):(.*)$/.exec(raw);
    if (key !== null && current !== null) {
      setKey(key[1], key[2]);
      continue;
    }
    const item = /^(\s*)-\s+(.*)$/.exec(raw);
    if (item !== null && current !== null && inMatch && item[1].length > (ruleIndent ?? 0)) {
      current.matches.push(unquote(item[2]));
    }
  }
  return rules;
}

function readPermissionFiles(homeDir) {
  const base = join(homeDir, '.kiro', 'workspace-roots');
  let entries;
  try {
    entries = readdirSync(base, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(base, entry.name, 'permissions.yaml');
    try {
      const stats = lstatSync(path);
      if (stats.isFile() && stats.size <= MAX_PERMISSION_FILE_BYTES) {
        found.push({ name: entry.name, rules: parsePermissionRules(readFileSync(path, 'utf8')) });
      }
    } catch {
      // A directory without a readable permission file is skipped.
    }
  }
  return found;
}

function hasShellRule(rules, effect, pattern) {
  return rules.some((rule) => rule.capability === 'shell' && rule.effect === effect && rule.matches.includes(pattern));
}

function checkRuleSnippet(report, ctx, deps) {
  const { manifest } = ctx;
  const home = deps.homeDir ?? process.env.HOME ?? '';
  const required = requiredRules(manifest);
  const marker = required[0];
  // >! The workspace hash is not documented: the file for this workspace is the one that already
  // >! holds the Shim's `local` allow rule.
  const candidates = readPermissionFiles(home).filter((file) => hasShellRule(file.rules, marker.effect, marker.pattern));
  if (candidates.length === 0) {
    report.add('STOP', 'rule snippet not installed (run local rules)');
    return;
  }
  if (candidates.length > 1) {
    report.add('WARN', `rule snippet found in ${candidates.length} workspace permission files`);
  }
  for (const file of candidates) {
    const label = candidates.length > 1 ? ` in ${file.name}` : '';
    const missing = required.filter((rule) => !hasShellRule(file.rules, rule.effect, rule.pattern));
    if (missing.length === 0) {
      report.add('ok', `rule snippet installed${label} (${required.length} rules)`);
      continue;
    }
    report.add('STOP', `rule snippet: ${missing.length} lines missing in workspace permission file${label}`);
    missing.slice(0, MAX_MISSING_LINES).forEach((rule) => report.add('STOP', `rule snippet missing ${rule.effect} ${rule.pattern}`));
    if (missing.length > MAX_MISSING_LINES) {
      report.add('STOP', `rule snippet (${missing.length - MAX_MISSING_LINES} more lines missing)`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Check 6: the Guard hook file and its mode

function checkHook(report, ctx) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(join(ctx.projectRoot, HOOK_FILE), 'utf8'));
  } catch {
    report.add('STOP', `hook file ${HOOK_FILE} missing or not valid JSON`);
    return;
  }
  const hook = Array.isArray(parsed?.hooks)
    ? parsed.hooks.find((entry) => entry?.action?.command === HOOK_COMMAND && entry?.trigger === 'PreToolUse')
    : undefined;
  if (hook === undefined) {
    report.add('STOP', `hook file does not run ${HOOK_COMMAND} on PreToolUse`);
    return;
  }
  const { hookMode } = ctx.manifest;
  if (hook.enabled !== true) {
    // The owner may set `enabled` to false when the hook delays commands it should allow. That is a
    // known state to report, not a reason to stop every run.
    report.add('WARN', 'hook disabled (enabled is not true)');
    return;
  }
  if (hookMode === 'enforce') {
    report.add('ok', 'hook enabled mode enforce');
  } else {
    report.add('WARN', `hook mode ${hookMode} (hook not enforcing)`);
  }
}

// ---------------------------------------------------------------------------------------------
// Check 7: refs

async function checkRefs(report, ctx, deps) {
  const { manifest } = ctx;
  const git = deps.git ?? createGit({
    cwd: ctx.projectRoot,
    pushRemote: manifest.pushRemote,
    neverTouchRemotes: manifest.neverTouchRemotes,
    env: ctx.gitEnv ?? process.env
  });
  try {
    const { current, rows } = await collectRefs(git, manifest);
    const parts = rows.map((row) => {
      const detail = row.position === 'level' ? `level with ${manifest.pushRemote}/${row.branch}` : row.position;
      return `${row.branch} ${detail}`;
    });
    const text = `refs on ${current}; ${parts.join('; ')}`;
    if (current !== manifest.devBranch) {
      report.add('STOP', `${text}; not on ${manifest.devBranch}`);
    } else if (rows.some((row) => row.position === 'unknown')) {
      report.add('WARN', `${text}; a branch is missing locally or on ${manifest.pushRemote}`);
    } else {
      report.add('ok', text);
    }
  } catch (error) {
    if (!(error instanceof GitCallError)) {
      throw error;
    }
    report.add('STOP', `refs ${error.stopText}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Check 8: each Stage, in child processes

function childEnvironment(ctx, token) {
  const source = ctx.childEnv ?? process.env;
  const env = {};
  for (const name of CHILD_ENV_NAMES) {
    if (typeof source[name] === 'string') {
      env[name] = source[name];
    }
  }
  env.AD_PROJECT_ROOT = ctx.projectRoot;
  if (token !== null) {
    env.AD_INTERNAL = token;
  }
  return env;
}

/**
 * Run one kit command as a child process and collect its output.
 *
 * @param {Object} options - Options
 * @param {string} options.nodePath - The Node binary
 * @param {string} options.adPath - Path of `ad.mjs`
 * @param {Array<string>} options.args - The words after `ad.mjs`
 * @param {Object.<string, string>} options.env - The child's environment
 * @param {number} [options.timeoutMs=PREFLIGHT_CHILD_TIMEOUT_MS] - Timeout
 * @param {Function} [options.spawnFn=spawn] - Replaces `spawn` (tests only)
 * @returns {Promise<{code: (number|null), stdout: string, stderr: string}>} The exit code (`null` after a
 *   timeout, a signal, an overflow, or a failure to start) and both streams
 * @example
 * const { code, stdout } = await runKitChild({ nodePath, adPath, args: ['test', 'names'], env });
 */
export function runKitChild({
  nodePath, adPath, args, env, timeoutMs = PREFLIGHT_CHILD_TIMEOUT_MS, spawnFn = spawn
}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let overflow = false;
    let settled = false;
    let child;
    const finish = (code) => {
      if (!settled) {
        settled = true;
        resolve({ code: overflow ? null : code, stdout, stderr });
      }
    };
    try {
      // >! spawn with an argument array and no shell. The words are fixed by this module and the Manifest's Stage names.
      child = spawnFn(nodePath, [adPath, ...args], {
        env, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, killSignal: 'SIGKILL'
      });
    } catch {
      settled = true;
      resolve({ code: null, stdout: '', stderr: '' });
      return;
    }
    const collect = (stream, append) => stream.on('data', (chunk) => {
      if (stdout.length + stderr.length + chunk.length > PREFLIGHT_CHILD_MAX_OUTPUT) {
        overflow = true;
        child.kill('SIGKILL');
        return;
      }
      append(chunk.toString('utf8'));
    });
    collect(child.stdout, (text) => {
      stdout += text;
    });
    collect(child.stderr, (text) => {
      stderr += text;
    });
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code));
  });
}

function splitLines(text) {
  return text.split('\n').map((entry) => entry.replace(/\r$/, '')).filter((entry) => entry !== '');
}

// The `STOP: ` and `WARN: ` lines a child printed on stderr, as text after the prefix.
function stderrFindings(stderr) {
  const stops = [];
  const warns = [];
  for (const entry of splitLines(stderr)) {
    if (entry.startsWith('STOP: ')) {
      stops.push(entry.slice(6));
    } else if (entry.startsWith('WARN: ')) {
      warns.push(entry.slice(6));
    }
  }
  return { stops, warns };
}

function protocolOf(stdout) {
  const checks = new Map();
  for (const entry of splitLines(stdout)) {
    const match = PROTOCOL_LINE.exec(entry);
    if (match !== null && !checks.has(match[2])) {
      checks.set(match[2], { level: match[1], detail: match[3] ?? '' });
    }
  }
  return checks;
}

function notReported(stage, check, result, stops) {
  const why = stops.length > 0 ? stops.join('; ') : `child exit ${result.code === null ? 'none' : result.code}`;
  return `${stage} ${check}: not reported (${why})`;
}

function reportProtocolCheck(report, stage, check, protocol, result, stops) {
  const found = protocol.get(check);
  if (found === undefined) {
    report.add('STOP', notReported(stage, check, result, stops));
    return;
  }
  report.add(found.level, `${stage} ${check}${found.detail === '' ? '' : `: ${found.detail}`}`);
}

function reportNames(report, stage, result) {
  const { stops } = stderrFindings(result.stderr);
  const rows = splitLines(result.stdout).map((entry) => NAMES_LINE.exec(entry)).filter((match) => match !== null);
  if (rows.length === 0) {
    report.add('STOP', notReported(stage, 'names', result, stops));
    return;
  }
  const missing = rows.filter((row) => row[2] === 'missing').map((row) => row[1]);
  const exist = rows.filter((row) => row[2] === 'exists').length;
  if (missing.length > 0) {
    report.add('STOP', `${stage} names: missing ${missing.join(', ')}`);
  } else if (result.code !== EXIT_OK) {
    report.add('STOP', notReported(stage, 'names', result, stops));
  } else {
    report.add('ok', `${stage} names: ${exist} exist`);
  }
  rows.filter((row) => row[2] === 'override differs').forEach((row) => {
    report.add('WARN', `${stage} names: override differs ${row[1]}`);
  });
}

function reportProbe(report, stage, result) {
  const { stops, warns } = stderrFindings(result.stderr);
  const reads = splitLines(result.stdout).map((entry) => PROBE_READ.exec(entry)).filter((match) => match !== null);
  const denied = splitLines(result.stdout).filter((entry) => PROBE_WRITE_DENIED.test(entry)).length;
  const owner = warns.includes(OWNER_WARNING);
  const skippedSimulation = warns.find((text) => text.startsWith(SIMULATION_SKIPPED));
  if (reads.length === 0) {
    report.add('STOP', notReported(stage, 'probe', result, stops));
    report.add('STOP', `${stage} identity: not reported`);
    return;
  }
  const failed = reads.filter((read) => read[3] !== 'ok' && !read[3].startsWith('skipped'));
  const skipped = reads.filter((read) => read[3].startsWith('skipped')).length;
  const blocked = stops.filter((text) => /allowed$|no usable answer$/.test(text));
  const problems = [
    ...failed.map((read) => `${read[1]} ${read[2]}: ${read[3]}`),
    ...blocked,
    ...stops.filter((text) => !blocked.includes(text))
  ];
  if (problems.length > 0) {
    report.add('STOP', `${stage} probe: ${problems.join('; ')}`);
  } else {
    const parts = [`${reads.length - skipped} reads ok`];
    if (skipped > 0) {
      parts.push(`${skipped} skipped`);
    }
    if (denied > 0) {
      parts.push(`${denied} writes denied`);
    }
    report.add('ok', `${stage} probe: ${parts.join(', ')}`);
  }
  if (owner) {
    report.add('WARN', `${stage} identity: ${OWNER_WARNING}`);
  } else if (skippedSimulation !== undefined) {
    report.add('WARN', `${stage} identity: ${skippedSimulation}`);
  } else if (denied > 0 || blocked.length > 0) {
    report.add('ok', `${stage} identity: AgentReadOnly role`);
  } else {
    report.add('STOP', `${stage} identity: not reported`);
  }
}

async function checkStage(report, ctx, stageName, runChild) {
  const token = randomBytes(32).toString('hex');
  const pre = await runChild(['__preflight', stageName], token);
  const protocol = protocolOf(pre.stdout);
  const preFindings = stderrFindings(pre.stderr);
  if (!protocol.has('account')) {
    // The Stage pre-checks of ad.mjs failed (identity call, STAGE_ID, a foreign Secret, names).
    const isAccount = preFindings.stops.some((text) => /^(caller identity|aws sts)/.test(text));
    report.add('STOP', `${stageName} ${isAccount ? 'account check' : 'stage setup'}: ${
      preFindings.stops.length > 0 ? preFindings.stops.join('; ') : `child exit ${pre.code === null ? 'none' : pre.code}`}`);
    return;
  }
  report.add('ok', `${stageName} account check`);
  const names = await runChild([stageName, 'names'], null);
  reportNames(report, stageName, names);
  reportProtocolCheck(report, stageName, 'templates', protocol, pre, preFindings.stops);
  reportProtocolCheck(report, stageName, 'secrets', protocol, pre, preFindings.stops);
  const probe = await runChild([stageName, 'probe'], null);
  reportProbe(report, stageName, probe);
  reportProtocolCheck(report, stageName, 'idle', protocol, pre, preFindings.stops);
}

// ---------------------------------------------------------------------------------------------
// Check 9: Extensions changed since the last Run that a Record names (G9)

async function checkExtensions(report, ctx, deps) {
  const { manifest } = ctx;
  const git = deps.git ?? createGit({
    cwd: ctx.projectRoot,
    pushRemote: manifest.pushRemote,
    neverTouchRemotes: manifest.neverTouchRemotes,
    env: ctx.gitEnv ?? process.env
  });
  try {
    // The newest commit that added or removed a line naming a Run ID in a Record.
    const { stdout } = await git.run(['log', '-G', 'Run ID', '--format=%H', '-n', '1', '--', '.kiro/specs/*/VERIFICATION.md']);
    const sha = stdout.trim();
    if (sha === '') {
      report.add('ok', 'extensions: no earlier run');
      return;
    }
    if (!FULL_SHA.test(sha)) {
      throw new GitCallError('git log failed');
    }
    const changed = await git.run(['log', '--name-only', '--format=', `${sha}..HEAD`, '--', '.kiro/agent-deploy/ext/']);
    const names = new Set();
    for (const path of splitLines(changed.stdout)) {
      const match = EXTENSION_PATH.exec(path);
      if (match !== null) {
        names.add(match[1]);
      }
    }
    if (names.size === 0) {
      report.add('ok', 'extensions: none changed');
      return;
    }
    [...names].sort().forEach((name) => report.add('WARN', `extension ${name} changed since ${sha.slice(0, 7)}`));
  } catch (error) {
    if (!(error instanceof GitCallError)) {
      throw error;
    }
    report.add('STOP', `extensions ${error.stopText}`);
  }
}

// ---------------------------------------------------------------------------------------------

/**
 * `local preflight`: run the checks of Requirement 10.2 in order, print one line per finding, and
 * write the report to the Run state when a Run exists (Requirement 10.5).
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`manifest`, `projectRoot`, `kitDir`,
 *   `kitVersion`, `bootstrap`, `parentEnvNames`)
 * @param {Array} [_args=[]] - No arguments
 * @param {Object} [deps] - Test hooks
 * @param {function(string): Promise<{found: boolean, text: string}>} [deps.toolVersion] - Reads a tool's `--version` line
 * @param {string} [deps.homeDir] - The home directory that holds `.kiro/workspace-roots`
 * @param {Object} [deps.git] - The git wrapper of `createGit`
 * @param {function(Array<string>, (string|null)): Promise<{code: (number|null), stdout: string, stderr: string}>} [deps.runChild] -
 *   Runs one child command: the words after `ad.mjs` and the internal token (or `null`)
 * @returns {Promise<number>} `0` when no line is `STOP`, else `1`
 * @throws {AwsCallError} Never: a failing child is reported as a `STOP` line
 * @example
 * const code = await runPreflight(ctx);
 */
export async function runPreflight(ctx, _args = [], deps = {}) {
  const report = new Report();
  const { bootstrap } = ctx;

  // Check 1.
  if (bootstrap.manifestErrors.length > 0 || bootstrap.majorMismatch !== null || ctx.manifest === null) {
    bootstrap.manifestErrors.forEach((text) => report.add('STOP', text));
    if (bootstrap.majorMismatch !== null) {
      report.add('STOP', bootstrap.majorMismatch);
    }
    return finish(ctx, report);
  }
  report.add('ok', `kit ${ctx.kitVersion} checksum, manifest ${ctx.manifest.kit}`);

  // Checks 2 to 7.
  await checkTools(report, ctx, deps);
  const usable = checkStageFiles(report, ctx);
  checkAgentEnvironment(report, ctx);
  checkRuleSnippet(report, ctx, deps);
  checkHook(report, ctx);
  await checkRefs(report, ctx, deps);

  // Check 8: each Stage in its own child processes, one after the other.
  const adPath = join(ctx.kitDir, 'scripts', 'ad.mjs');
  const runChild = deps.runChild ?? ((words, token) => runKitChild({
    nodePath: process.execPath, adPath, args: words, env: childEnvironment(ctx, token), spawnFn: ctx.spawnFn ?? spawn
  }));
  for (const stageName of ctx.manifest.stageNames()) {
    if (usable.get(stageName) === true) {
      await checkStage(report, ctx, stageName, runChild);
    } else {
      report.add('STOP', `${stageName} checks skipped (stage file)`);
    }
  }

  // Check 9.
  await checkExtensions(report, ctx, deps);
  return finish(ctx, report);
}

// Print the result, and write the masked report to the current Run's state.
function finish(ctx, report) {
  const mask = currentMask();
  const lines = report.lines.map((text) => (mask === null ? text : mask(text)));
  const result = report.failed ? 'STOP' : 'ok';
  const summary = `${[...lines, `result ${result} at ${formatUtc(Date.now())}`].join('\n')}\n`;
  try {
    writeRunSummary(ctx.projectRoot, 'preflight.txt', summary);
  } catch {
    // The report is already printed. A Run state that cannot be written is not a preflight failure.
  }
  return report.failed ? EXIT_STOP : EXIT_OK;
}
