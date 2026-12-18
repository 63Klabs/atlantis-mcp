// The Guard hook of the agent-deploy kit (Requirement 15, design.md Section 17, G2 and G6).
//
// `local hook` calls `runHook`. It reads the PreToolUse event from stdin (at most 64 KiB), takes
// `tool_input.command`, and calls the pure `decide(command, manifestView, hostHashes)`.
//
//   mode      decision `block`                         decision `allow`   no `tool_input.command`
//   enforce   stderr `agent-deploy guard: <reason>`,   exit 0             log `unparsed <keys>`, exit 0
//             exit 2
//   observe   log `would-block <reason>`, exit 0       exit 0             log `unparsed <keys>`, exit 0
//
// G6: a failure before `decide` runs (a stale checksum, an invalid Manifest, an unreadable
// `hosts.sha256`, bad input) is logged as `<utc> error <class>` and exits 0 in `observe` mode and 2
// with `agent-deploy guard: kit error` in `enforce` mode. ad.mjs supplies `ctx.reportKitError` for
// that, because a checksum failure happens before this file can be trusted to load.
//
// >! The hook is a guard against mistakes. The identity is the boundary (design.md principle 1).
// >! It prints a reason from a fixed list and never a value: not a Stage file name, a profile, a
// >! StageId, a host, or any part of the command. Profile names, StageIds, and name prefixes read
// >! from the Stage files stay in memory only.
// >! Node built-in modules and two kit libraries (themselves built-in only) are imported.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { appendRunRootLine, readRunRootLines } from '../lib/state.mjs';
import { formatUtc } from '../lib/time.mjs';

/** The most the hook reads from stdin, in bytes (Requirement 15). */
export const MAX_STDIN_BYTES = 64 * 1024;

/** The file under `.agent-run/` that holds the hook's log lines. */
export const HOOK_LOG = 'hook.log';

/** Deepest nesting of `$(...)`, backticks, `sh -c`, and `eval` that `decide` follows. */
export const MAX_DEPTH = 4;

/** The reasons `decide` can return. */
export const REASONS = Object.freeze(['stage file', 'push', 'remote', 'aws', 'curl', 'profile', 'stage id']);

const MAX_STAGE_FILE_BYTES = 64 * 1024;
const MAX_WORDS_FOR_HOSTS = 500;
const MAX_LOG_KEYS = 20;
const LOG_KEY = /^[A-Za-z0-9_.-]{1,40}$/;
const CLASS_LABEL = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_IDENTIFIER = /^[A-Za-z0-9_.@+=,:/-]{1,128}$/;
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

// Commands that read or copy a file, which a Stage file must never reach (Section 17).
const STAGE_FILE_READERS = new Set([
  '.', 'source', 'cat', 'head', 'tail', 'less', 'more', 'grep', 'sed', 'awk', 'cut', 'sort', 'diff',
  'strings', 'xxd', 'od', 'base64', 'cp', 'mv'
]);

// Verbs that write (Requirement 15.3).
const AWS_WRITE_PREFIXES = Object.freeze([
  'create', 'put', 'update', 'delete', 'start', 'stop', 'retry', 'set', 'execute', 'continue', 'cancel', 'deploy'
]);

// AWS CLI global options that take a value in the next word.
const AWS_OPTIONS_WITH_VALUE = new Set([
  '--profile', '--region', '--output', '--query', '--endpoint-url', '--ca-bundle', '--cli-read-timeout',
  '--cli-connect-timeout', '--color', '--cli-binary-format', '--cli-input-json', '--cli-input-yaml'
]);

// Words that run the next command. Value: the options that take a value in the next word.
const WRAPPERS = new Map([
  ['sudo', new Set(['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U', '-r', '-t'])],
  ['env', new Set(['-u', '-C'])],
  ['command', new Set()],
  ['time', new Set()],
  ['timeout', new Set(['-s', '-k', '--signal', '--kill-after'])],
  ['exec', new Set()],
  ['nohup', new Set()],
  ['nice', new Set(['-n'])]
]);

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

// Outside quotes these end a part: `;`, `&` (also `&&`), `|` (also `||`), a newline, parentheses
// (subshells and the inside of `$(...)`), and the backtick.
const SEPARATORS = new Set([';', '&', '|', '\n', '(', ')', '`']);

// ---------------------------------------------------------------------------------------------
// Splitting and tokens

/**
 * Split a command into parts at `;`, `&&`, `||`, `|`, `&`, newlines, parentheses, and backticks
 * that are outside single or double quotes (Requirement 15.2). When a quote is not closed, the
 * whole text is one part and `balanced` is `false`.
 *
 * @param {string} text - The command
 * @returns {{parts: Array<string>, balanced: boolean}} The non-empty parts, trimmed, and whether every quote was closed
 * @example
 * splitCommand('echo "a; b"; ls'); // { parts: ['echo "a; b"', 'ls'], balanced: true }
 */
export function splitCommand(text) {
  const parts = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '\'') {
      current += ch;
      if (ch === '\'') {
        quote = null;
      }
      continue;
    }
    if (ch === '\\' && i + 1 < text.length) {
      current += ch + text[i + 1];
      i += 1;
      continue;
    }
    if (quote === '"') {
      current += ch;
      if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (SEPARATORS.has(ch)) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return { parts: parts.map((part) => part.trim()).filter((part) => part !== ''), balanced: quote === null };
}

/**
 * Split one part into words and remove the quotes. With `lenient`, separator characters outside
 * quotes count as spaces (the text had an unclosed quote and is one part).
 *
 * @param {string} text - One part
 * @param {boolean} [lenient=false] - Treat unquoted separators as word breaks
 * @returns {Array<string>} The words
 * @example
 * tokenize('git push "origin" dev'); // ['git', 'push', 'origin', 'dev']
 */
export function tokenize(text, lenient = false) {
  const words = [];
  let word = '';
  let hasWord = false;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '\'') {
      if (ch === '\'') {
        quote = null;
      } else {
        word += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < text.length && '"\\$`\n'.includes(text[i + 1])) {
        word += text[i + 1];
        i += 1;
      } else {
        word += ch;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      hasWord = true;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 < text.length) {
        // A backslash and a newline continue the line and add nothing.
        if (text[i + 1] !== '\n') {
          word += text[i + 1];
          hasWord = true;
        }
        i += 1;
      }
      continue;
    }
    if (/\s/.test(ch) || (lenient && SEPARATORS.has(ch))) {
      if (hasWord) {
        words.push(word);
        word = '';
        hasWord = false;
      }
      continue;
    }
    word += ch;
    hasWord = true;
  }
  if (hasWord) {
    words.push(word);
  }
  return words;
}

// The text inside `$(...)` and `` `...` `` in a part. Single-quoted text is skipped. Outside
// quotes, splitCommand already cut these apart; this finds the ones inside double quotes.
function extractSubstitutions(text) {
  const found = [];
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '\'') {
      if (ch === '\'') {
        quote = null;
      }
      continue;
    }
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\'' && quote === null) {
      quote = ch;
      continue;
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"';
      continue;
    }
    if (ch === '$' && text[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      for (; j < text.length && depth > 0; j += 1) {
        if (text[j] === '(') {
          depth += 1;
        } else if (text[j] === ')') {
          depth -= 1;
        }
      }
      found.push(text.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    } else if (ch === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== '`') {
        j += text[j] === '\\' ? 2 : 1;
      }
      found.push(text.slice(i + 1, j));
      i = j;
    }
  }
  return found;
}

function baseName(word) {
  return word.slice(word.lastIndexOf('/') + 1);
}

// The first word after the wrappers and `NAME=value` words is the command (Section 17).
function resolveCommand(words) {
  let i = 0;
  for (;;) {
    while (i < words.length && ASSIGNMENT.test(words[i])) {
      i += 1;
    }
    if (i >= words.length) {
      return null;
    }
    const name = baseName(words[i]);
    const valueOptions = WRAPPERS.get(name);
    if (valueOptions === undefined) {
      return { name, args: words.slice(i + 1) };
    }
    i += 1;
    while (i < words.length && words[i].startsWith('-') && words[i] !== '--') {
      i += valueOptions.has(words[i]) ? 2 : 1;
    }
    if (words[i] === '--') {
      i += 1;
    }
    if (name === 'timeout') {
      i += 1; // the duration
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The view: what the hook knows from the Manifest and the Stage files

function toSet(value) {
  return value instanceof Set ? value : new Set(value ?? []);
}

function normalizeView(view) {
  return {
    pushRemote: view?.pushRemote ?? '',
    devBranch: view?.devBranch ?? '',
    neverTouchRemotes: [...(view?.neverTouchRemotes ?? [])],
    stageFiles: [...(view?.stageFiles ?? [])],
    stageBranches: [...(view?.stageBranches ?? [])],
    profiles: toSet(view?.profiles),
    stageIds: toSet(view?.stageIds),
    namePrefixes: toSet(view?.namePrefixes)
  };
}

function unquote(value) {
  const text = value.trim();
  if (text.length >= 2 && (text[0] === '"' || text[0] === '\'') && text[text.length - 1] === text[0]) {
    return text.slice(1, -1);
  }
  return text;
}

// >! The hook's only Stage-file read. It takes four names and keeps the values in memory. A file
// >! that is missing, a link, too large, or outside the project gives nothing (so every profile
// >! is then unlisted, which blocks). No value is ever printed or logged.
function readStageIdentifiers(projectRoot, file) {
  const path = resolve(projectRoot, file);
  const inside = relative(projectRoot, path);
  if (inside.startsWith('..') || isAbsolute(inside)) {
    return {};
  }
  let text;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_STAGE_FILE_BYTES) {
      return {};
    }
    text = readFileSync(path, 'utf8');
  } catch {
    return {};
  }
  const values = {};
  for (const entry of text.split('\n')) {
    const match = /^\s*(?:export\s+)?(PREFIX|PROJECT_ID|STAGE_ID|PROFILE)=(.*)$/.exec(entry.replace(/\r$/, ''));
    if (match === null) {
      continue;
    }
    const value = unquote(match[2]);
    if (SAFE_IDENTIFIER.test(value)) {
      values[match[1]] = value;
    }
  }
  return values;
}

/**
 * Build the view `decide` needs: the Manifest's remotes, branches, and Stage file paths, and the
 * profile names, StageIds, and `<PREFIX>-<PROJECT_ID>-` name starts read from the Stage files
 * (G2). The Stage files are read into memory only.
 *
 * @param {Object} manifest - A Manifest object
 * @param {string} projectRoot - The project root
 * @returns {{pushRemote: string, devBranch: string, neverTouchRemotes: Array<string>,
 *   stageFiles: Array<string>, stageBranches: Array<string>, profiles: Set<string>,
 *   stageIds: Set<string>, namePrefixes: Set<string>}} The view
 * @example
 * const view = buildHookView(manifest, '/work/project');
 */
export function buildHookView(manifest, projectRoot) {
  const view = {
    pushRemote: manifest.pushRemote,
    devBranch: manifest.devBranch,
    neverTouchRemotes: [...manifest.neverTouchRemotes],
    stageFiles: [],
    stageBranches: [],
    profiles: new Set(),
    stageIds: new Set(),
    namePrefixes: new Set()
  };
  for (const name of manifest.stageNames()) {
    const stage = manifest.stage(name);
    view.stageFiles.push(stage.file);
    view.stageBranches.push(stage.branch);
    const values = readStageIdentifiers(projectRoot, stage.file);
    if (values.PROFILE !== undefined) {
      view.profiles.add(values.PROFILE);
    }
    if (values.STAGE_ID !== undefined) {
      view.stageIds.add(values.STAGE_ID);
    }
    if (values.PREFIX !== undefined && values.PROJECT_ID !== undefined) {
      view.namePrefixes.add(`${values.PREFIX}-${values.PROJECT_ID}-`);
    }
  }
  return view;
}

// ---------------------------------------------------------------------------------------------
// The checks, one per reason

function fileBase(path) {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

// A shell glob against one file name. A name that starts with `.` needs a pattern that starts
// with `.`, as the shell does without `dotglob`. Consecutive `*` collapse, and the name is short.
function globMatches(pattern, name) {
  if (name.startsWith('.') && !pattern.startsWith('.')) {
    return false;
  }
  let source = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') {
      if (!source.endsWith('[^/]*')) {
        source += '[^/]*';
      }
    } else if (ch === '?') {
      source += '[^/]';
    } else if (ch === '[' && pattern.indexOf(']', i + 2) > 0) {
      const end = pattern.indexOf(']', i + 2);
      source += `[${pattern.slice(i + 1, end).replace(/\\/g, '\\\\').replace(/^!/, '^')}]`;
      i = end;
    } else {
      source += ch.replace(/[.+^${}()|\\[\]]/g, '\\$&');
    }
  }
  try {
    return new RegExp(`${source}$`).test(name);
  } catch {
    return false;
  }
}

// Does the word name a Stage file, directly, as `--opt=<file>`, as `<<file`, or as a glob?
function namesStageFile(word, view) {
  const candidates = [word, word.replace(/^[<>]+/, '')];
  const equals = word.lastIndexOf('=');
  if (equals >= 0) {
    candidates.push(word.slice(equals + 1));
  }
  for (const candidate of candidates) {
    if (candidate === '') {
      continue;
    }
    const base = fileBase(candidate);
    const isGlob = /[*?[]/.test(base) && base.length <= 200;
    for (const file of view.stageFiles) {
      const target = fileBase(file);
      if (base === target || (isGlob && globMatches(base, target))) {
        return true;
      }
    }
  }
  return false;
}

// An input redirect from a Stage file: `< file`, `<file`, or `$(< file)`.
function redirectsFromStageFile(words, view) {
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === '<' && i + 1 < words.length && namesStageFile(words[i + 1], view)) {
      return true;
    }
    if (word.length > 1 && word[0] === '<' && word[1] !== '<' && namesStageFile(word.slice(1), view)) {
      return true;
    }
  }
  return false;
}

function checksStageFile(words, resolved, view) {
  if (redirectsFromStageFile(words, view)) {
    return true;
  }
  return resolved !== null
    && STAGE_FILE_READERS.has(resolved.name)
    && resolved.args.some((arg) => namesStageFile(arg, view));
}

// `git [global options] <subcommand> ...`: the subcommand and the words after it.
function gitSubcommand(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(args[i]) ? 2 : 1;
  }
  return { subcommand: args[i], rest: args.slice(i + 1) };
}

// The three refspec forms of the Rule snippet: the dev branch, the dev branch to the first Stage's
// branch, and any ref to a later Stage's branch (`<ref>:refs/heads/<branch>`).
function allowedRefspec(refspec, view) {
  const [first, ...later] = view.stageBranches;
  if (refspec === view.devBranch) {
    return true;
  }
  if (first !== undefined && refspec === `${view.devBranch}:${first}`) {
    return true;
  }
  const colon = refspec.indexOf(':');
  if (colon <= 0) {
    return false;
  }
  const source = refspec.slice(0, colon);
  const destination = refspec.slice(colon + 1);
  return SAFE_REF.test(source) && !source.includes('..') && !source.endsWith('/')
    && later.some((branch) => destination === `refs/heads/${branch}`);
}

function checksPush(resolved, view) {
  if (resolved === null || resolved.name !== 'git') {
    return false;
  }
  const { subcommand, rest } = gitSubcommand(resolved.args);
  if (subcommand !== 'push') {
    return false;
  }
  // An option (`--force`, `-f`, `--delete`, `--mirror`, `--all`) is never one of the three forms.
  if (rest.some((word) => word.startsWith('-'))) {
    return true;
  }
  const [remote, ...refspecs] = rest;
  return remote !== view.pushRemote || refspecs.length !== 1 || !allowedRefspec(refspecs[0], view);
}

// Split at `..`, `...`, `^`, `~`, `:`, and `=`, as git.mjs does, then compare each piece.
function namesRemote(word, remotes) {
  return word.split(/\.\.\.?|[\^~:=]/).some((piece) => remotes.some((remote) => (
    piece === remote || piece.startsWith(`${remote}/`) || piece.includes(`remotes/${remote}/`)
  )));
}

function checksRemote(resolved, view) {
  return resolved !== null
    && resolved.name === 'git'
    && view.neverTouchRemotes.length > 0
    && resolved.args.some((word) => namesRemote(word, view.neverTouchRemotes));
}

// The first two words of an `aws` command that are not options: the service and the verb.
function awsServiceAndVerb(args) {
  const positional = [];
  for (let i = 0; i < args.length && positional.length < 2; i += 1) {
    const word = args[i];
    if (word.startsWith('--')) {
      if (!word.includes('=') && AWS_OPTIONS_WITH_VALUE.has(word)) {
        i += 1;
      }
    } else if (!word.startsWith('-')) {
      positional.push(word);
    }
  }
  return positional;
}

function checksAws(resolved) {
  if (resolved === null || resolved.name !== 'aws') {
    return false;
  }
  const [service = '', verb = ''] = awsServiceAndVerb(resolved.args).map((word) => word.toLowerCase());
  if (service === 'ssm' || service === 'secretsmanager') {
    return true;
  }
  if (service === 'kms' && verb === 'decrypt') {
    return true;
  }
  return AWS_WRITE_PREFIXES.some((prefix) => verb.startsWith(prefix));
}

// The host a word may name, as written and in lower case: the part after `--opt=`, without the
// scheme, user information, port, path, and trailing dot.
function hostCandidates(word) {
  let text = word;
  if (text.startsWith('--')) {
    const equals = text.indexOf('=');
    if (equals < 0) {
      return [];
    }
    text = text.slice(equals + 1);
  } else if (text.startsWith('-')) {
    return [];
  }
  text = text.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '');
  const authority = text.split(/[/?#]/, 1)[0];
  const host = authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d*$/, '').replace(/\.$/, '');
  return host === '' ? [] : [host, host.toLowerCase()];
}

function checksCurl(resolved, hashes) {
  if (resolved === null || (resolved.name !== 'curl' && resolved.name !== 'wget') || hashes.size === 0) {
    return false;
  }
  return resolved.args.slice(0, MAX_WORDS_FOR_HOSTS).some((word) => hostCandidates(word).some((host) => (
    hashes.has(createHash('sha256').update(host).digest('hex'))
  )));
}

// `--profile <x>`, `--profile=<x>`, or `AWS_PROFILE=<x>` where <x> is not a Stage file's PROFILE.
function checksProfile(words, view) {
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    let value = null;
    if (word === '--profile') {
      value = words[i + 1] ?? '';
    } else if (word.startsWith('--profile=')) {
      value = word.slice('--profile='.length);
    } else if (word.startsWith('AWS_PROFILE=')) {
      value = word.slice('AWS_PROFILE='.length);
    }
    if (value !== null && !view.profiles.has(value)) {
      return true;
    }
  }
  return false;
}

// G2: an `aws` word that holds `<PREFIX>-<PROJECT_ID>-<x>` where <x> is not a Stage's STAGE_ID.
function checksStageId(words, resolved, view) {
  if (resolved === null || resolved.name !== 'aws' || view.stageIds.size === 0) {
    return false;
  }
  for (const marker of view.namePrefixes) {
    for (const word of words) {
      let from = 0;
      for (;;) {
        const at = word.indexOf(marker, from);
        if (at < 0) {
          break;
        }
        const next = /^[A-Za-z0-9]+/.exec(word.slice(at + marker.length));
        if (next !== null && !view.stageIds.has(next[0])) {
          return true;
        }
        from = at + marker.length;
      }
    }
  }
  return false;
}

// The script of `sh -c <script>` and `eval <words>`, which `decide` checks as a command too.
function nestedScript(resolved) {
  if (resolved === null) {
    return null;
  }
  if (resolved.name === 'eval') {
    return resolved.args.join(' ');
  }
  if (SHELLS.has(resolved.name)) {
    const flag = resolved.args.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
    if (flag >= 0 && flag + 1 < resolved.args.length) {
      return resolved.args[flag + 1];
    }
  }
  return null;
}

function checkPart(part, view, hashes, depth, lenient) {
  const words = tokenize(part, lenient);
  if (words.length === 0) {
    return null;
  }
  if (depth < MAX_DEPTH) {
    for (const inner of extractSubstitutions(part)) {
      const reason = decideText(inner, view, hashes, depth + 1);
      if (reason !== null) {
        return reason;
      }
    }
  }
  const resolved = resolveCommand(words);
  if (checksStageFile(words, resolved, view)) {
    return 'stage file';
  }
  if (checksPush(resolved, view)) {
    return 'push';
  }
  if (checksRemote(resolved, view)) {
    return 'remote';
  }
  if (checksAws(resolved)) {
    return 'aws';
  }
  if (checksCurl(resolved, hashes)) {
    return 'curl';
  }
  if (checksProfile(words, view)) {
    return 'profile';
  }
  if (checksStageId(words, resolved, view)) {
    return 'stage id';
  }
  const script = depth < MAX_DEPTH ? nestedScript(resolved) : null;
  return script === null ? null : decideText(script, view, hashes, depth + 1);
}

function decideText(text, view, hashes, depth) {
  const { parts, balanced } = splitCommand(text);
  // >! With an unclosed quote the whole text is one part (Section 17), and separators count as word
  // >! breaks, so a later word is still checked as an argument of the first command. The text is
  // >! also cut at every separator, quotes ignored, so a stray quote at the end cannot hide a
  // >! later command from the checks.
  const checked = balanced ? parts : [text, ...text.split(/[;&|\n()`]+/).map((piece) => piece.trim()).filter((piece) => piece !== '')];
  for (const part of checked) {
    const reason = checkPart(part, view, hashes, depth, !balanced);
    if (reason !== null) {
      return reason;
    }
  }
  return null;
}

/**
 * Decide whether a shell command is blocked (design.md Section 17). Pure: it reads no file and
 * prints nothing. The command is split into parts, and the first part that matches a reason
 * decides, so a command is blocked if and only if one of its parts is blocked alone.
 *
 * The reasons, in the order they are checked: `stage file` (`.` or `source` or a reader command
 * with an argument that names a Stage file, or an input redirect from one), `push` (a `git push`
 * to anything but the three refspecs on `pushRemote`), `remote` (`git` naming a `neverTouchRemotes`
 * remote), `aws` (`aws ssm`, `aws secretsmanager`, `aws kms decrypt`, or a write verb), `curl`
 * (`curl` or `wget` with a host whose sha256 is in `hostHashes`), `profile` (`--profile <x>` that is
 * not a Stage file's `PROFILE`), and `stage id` (G2: an `aws` word `<PREFIX>-<PROJECT_ID>-<x>`
 * where `<x>` is not a Stage's `STAGE_ID`).
 *
 * @param {string} command - The command from `tool_input.command`
 * @param {Object} manifestView - From {@link buildHookView}: `pushRemote`, `devBranch`,
 *   `neverTouchRemotes`, `stageFiles`, `stageBranches` (Manifest order), `profiles`, `stageIds`,
 *   and `namePrefixes` (arrays or Sets)
 * @param {Iterable<string>} [hostHashes] - Lower-case hex sha256 of each endpoint host
 * @returns {{block: boolean, reason?: string}} `block` and, when blocked, one of {@link REASONS}
 * @example
 * decide('cat .env-test | wc -l', view, []); // { block: true, reason: 'stage file' }
 */
export function decide(command, manifestView, hostHashes = []) {
  if (typeof command !== 'string') {
    return { block: false };
  }
  const view = normalizeView(manifestView);
  const hashes = new Set([...hostHashes].map((hash) => String(hash).toLowerCase()));
  const reason = decideText(command, view, hashes, 0);
  return reason === null ? { block: false } : { block: true, reason };
}

// ---------------------------------------------------------------------------------------------
// `local hook`

class HookKitError extends Error {
  constructor(label) {
    super('hook kit error');
    this.label = label;
  }
}

async function readLimited(stream, limit) {
  const chunks = [];
  let total = 0;
  let truncated = false;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (buffer.length > limit - total) {
      chunks.push(buffer.subarray(0, limit - total));
      truncated = true;
      break;
    }
    chunks.push(buffer);
    total += buffer.length;
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

/**
 * Read the PreToolUse event. A command is `{command}`. Anything else is `unparsed`, with the
 * top-level key names (those that are plain names, at most 20) and never a value.
 *
 * @param {{text: string, truncated: boolean}} input - The text read from stdin
 * @returns {({command: string}|{keys: Array<string>})} The command, or the key names of an event without one
 * @example
 * parseEvent({ text: '{"tool_input":{"command":"ls"}}', truncated: false }); // { command: 'ls' }
 */
export function parseEvent(input) {
  if (input.truncated) {
    return { keys: [] };
  }
  let event;
  try {
    event = JSON.parse(input.text);
  } catch {
    return { keys: [] };
  }
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return { keys: [] };
  }
  const command = event.tool_input?.command;
  if (typeof command === 'string') {
    return { command };
  }
  return { keys: Object.keys(event).filter((key) => LOG_KEY.test(key)).slice(0, MAX_LOG_KEYS) };
}

function errorLabel(error) {
  if (error instanceof HookKitError) {
    return error.label;
  }
  const name = error?.constructor?.name;
  return typeof name === 'string' && CLASS_LABEL.test(name) ? name : 'Error';
}

/**
 * `local hook`: act on one PreToolUse event (Requirement 15). It reads at most 64 KiB from stdin.
 * It prints nothing to stdout. In `enforce` mode a blocked command prints one line to stderr and
 * exits 2.
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`manifest`, `bootstrap`,
 *   `projectRoot`, `reportKitError`). Tests may set `ctx.stdin`, `ctx.stderr`, and `ctx.now`
 * @returns {Promise<number>} `0` to allow, `2` to block (`enforce`) or for a kit error in `enforce` mode
 * @example
 * const code = await runHook(ctx); // 0
 */
export async function runHook(ctx) {
  const stdin = ctx.stdin ?? process.stdin;
  const stderr = ctx.stderr ?? process.stderr;
  const now = ctx.now ?? Date.now;
  let mode;
  let parsed;
  let view = null;
  let hashes = [];
  try {
    const { manifest, bootstrap } = ctx;
    // G6: a Manifest that is not valid is a kit error, and the mode comes from a lenient read.
    if (manifest === null || manifest === undefined || (bootstrap?.manifestErrors ?? []).length > 0
      || (bootstrap?.majorMismatch ?? null) !== null) {
      throw new HookKitError('manifest');
    }
    mode = manifest.hookMode;
    parsed = parseEvent(await readLimited(stdin, MAX_STDIN_BYTES));
    if (parsed.command !== undefined) {
      view = buildHookView(manifest, ctx.projectRoot);
      hashes = readRunRootLines(ctx.projectRoot, 'hosts.sha256');
    }
  } catch (error) {
    return ctx.reportKitError(errorLabel(error));
  }

  // A log failure after the decision never changes it: the hook exits as the mode table says.
  const log = (text) => {
    try {
      appendRunRootLine(ctx.projectRoot, HOOK_LOG, `${formatUtc(now())} ${text}`);
    } catch {
      // The log is a record for the owner. Not being able to write it is not a reason to block.
    }
  };
  if (parsed.command === undefined) {
    log(['unparsed', ...parsed.keys].join(' '));
    return 0;
  }
  const decision = decide(parsed.command, view, hashes);
  if (!decision.block) {
    return 0;
  }
  if (mode === 'enforce') {
    stderr.write(`agent-deploy guard: ${decision.reason}\n`);
    return 2;
  }
  log(`would-block ${decision.reason}`);
  return 0;
}
