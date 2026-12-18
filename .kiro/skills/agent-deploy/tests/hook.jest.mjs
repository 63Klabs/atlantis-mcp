// Tests for the Guard hook (Requirement 15, design.md Section 17, G2 and G6).
//
//   1. `decide`: block and allow samples for each reason, quoted separators, unbalanced quotes,
//      substitutions, wrappers, and P7 (a command is blocked if and only if one of its parts is
//      blocked alone).
//   2. `buildHookView`: what is read from the Stage files of a temporary project.
//   3. `runHook` in process: both modes for every reason, `unparsed <keys>` with key names only,
//      the 64 KiB limit, and the G6 error path.
//   4. `local hook` through the Shim: the exit codes, the single stderr line, the log, a stale
//      checksum and a script that does not load (G6), and the run time.
//
// Nothing here reads the real `~/.kiro`, a Stage file of this repository, or calls AWS. Every
// Stage file is written into a temporary project with fake values.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import { createHash } from 'node:crypto';
import {
  chmodSync, cpSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { reportHookKitError } from '../scripts/ad.mjs';
import {
  MAX_STDIN_BYTES, REASONS, buildHookView, decide, parseEvent, runHook, splitCommand, tokenize
} from '../scripts/hooks/pretooluse-guard.mjs';
import { loadManifest } from '../scripts/lib/manifest.mjs';
import { appendRunRootLine } from '../scripts/lib/state.mjs';
import { KIT_DIR, makeProject } from './helpers/project.mjs';
import { writeChecksums } from './tools/write-checksums.mjs';

function fcOptions(numRuns = 50) {
  // >! The seed is printed on failure (verbose), so a failing run can be repeated with FC_SEED.
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns, seed, verbose: 1 };
}

const HOST = 'mcp.example.invalid';
const HOST_HASH = createHash('sha256').update(HOST).digest('hex');

// A hand-built view, as buildHookView returns for the default project of helpers/project.mjs.
const VIEW = Object.freeze({
  pushRemote: 'origin',
  devBranch: 'dev',
  neverTouchRemotes: ['github'],
  stageFiles: ['.env-test', '.env-beta'],
  stageBranches: ['test', 'beta'],
  profiles: ['fake-test-profile', 'fake-beta-profile'],
  stageIds: ['test', 'beta'],
  namePrefixes: ['acme-demoapp-']
});

const reasonOf = (command, hashes = [HOST_HASH]) => {
  const decision = decide(command, VIEW, hashes);
  return decision.block ? decision.reason : null;
};

// One group per reason: commands that must be blocked with that reason, and commands that must pass.
const SAMPLES = Object.freeze({
  'stage file': {
    block: [
      'cat .env-test', 'source .env-beta', '. ./.env-test', 'head -n 3 ./.env-beta', 'tail /abs/dir/.env-test',
      'grep KEY /abs/path/.env-test', 'cp .env-test /tmp/copy', 'mv .env-beta moved', 'sed -n 1p .env-test',
      'awk 1 .env-beta', 'base64 .env-test', 'cat .env-*', 'cat .env-t?st', 'cat .env-[tb]e*', 'cat < .env-test',
      'cat <.env-test', 'echo $(< .env-test)', 'echo "$(cat .env-test)"', 'echo `cat .env-beta`',
      'bash -c "cat .env-test"', 'sh -c \'source .env-beta\'', 'eval "cat .env-test"', 'sudo cat .env-test',
      'timeout 5 cat .env-test', 'FOO=1 cat .env-test', 'env -i cat .env-test', 'nohup cat .env-test',
      'true && cat .env-test', 'ls | cat .env-beta', 'cat "./.env-test"', 'cat \'.env-test\'',
      'while read l; do :; done < .env-test'
    ],
    allow: [
      'ls -la', 'cat README.md', 'cat .gitignore', 'echo .env-test', 'ls .env-test', 'cat *', 'cat .env',
      'git status --short', '.kiro/agent-deploy/ad test idle', 'cat .envrc'
    ]
  },
  push: {
    block: [
      'git push origin main', 'git push origin dev:main', 'git push --force origin dev', 'git push -f origin dev',
      'git push origin +dev', 'git push origin dev test', 'git push github dev', 'git push origin dev:beta',
      'git push origin HEAD:beta', 'git push', 'git push origin', 'git push origin :test',
      'git push origin --delete test', 'git push --mirror origin', 'git push origin --all',
      'git -C . push origin main', 'git push origin dev:refs/heads/main', 'git push origin dev:refs/heads/test',
      'git push --tags origin', 'git push origin ../x:refs/heads/beta', 'sudo git push origin main',
      'bash -c "git push origin main"'
    ],
    allow: [
      'git push origin dev', 'git push origin dev:test', 'git push origin HEAD:refs/heads/beta',
      'git push origin abc123:refs/heads/beta', 'git -C . push origin dev', 'git status', 'git log -3'
    ]
  },
  remote: {
    block: [
      'git fetch github', 'git log github/main', 'git remote show github', 'git diff origin..github/main',
      'git branch -r --contains refs/remotes/github/main', 'git pull github main', 'git ls-remote github'
    ],
    allow: ['git fetch origin', 'git log origin/dev', 'git diff HEAD~1', 'echo github']
  },
  aws: {
    block: [
      'aws ssm get-parameter --name x', 'aws secretsmanager get-secret-value --secret-id x',
      'aws kms decrypt --key-id x', 'aws codepipeline start-pipeline-execution --name x',
      'aws s3api put-object --bucket b --key k', 'aws cloudformation delete-stack --stack-name s',
      'aws cloudformation deploy --stack-name s', 'aws --region us-east-1 ssm describe-parameters',
      'aws --profile fake-test-profile cloudformation update-stack', 'aws iam create-user --user-name u',
      'aws codepipeline retry-stage-execution', 'aws cloudwatch set-alarm-state', 'aws deploy continue-deployment',
      'aws deploy stop-deployment', 'aws cloudformation cancel-update-stack', 'aws cloudformation execute-change-set',
      '/usr/bin/aws ssm get-parameter', 'sudo -u root aws ssm describe-parameters', 'timeout 30 aws secretsmanager list-secrets',
      'aws --region=us-east-1 ssm get-parameter', 'AWS_REGION=us-east-1 aws ssm get-parameter', 'aws SSM get-parameter'
    ],
    allow: [
      'aws sts get-caller-identity', 'aws kms list-keys', 'aws logs filter-log-events --log-group-name g',
      'aws s3 ls', 'aws cloudformation describe-stacks --stack-name acme-demoapp-test-Application',
      'aws lambda get-function-configuration --function-name f', 'echo aws ssm get-parameter'
    ]
  },
  curl: {
    block: [
      `curl https://${HOST}/mcp/v1`, `curl -s -X POST https://${HOST.toUpperCase()}:443/x`, `wget ${HOST}`,
      `curl --url=https://${HOST}/`, `curl -H "x: y" https://user@${HOST}/`, `curl https://${HOST}.`,
      `sudo curl http://${HOST}/a?b=c`
    ],
    allow: ['curl https://example.com', 'curl https://other.example.invalid/mcp', 'wget -O out https://example.org/a']
  },
  profile: {
    block: [
      'aws sts get-caller-identity --profile agent-deploy-hook-marker', 'aws sts get-caller-identity --profile=owner',
      'AWS_PROFILE=owner aws sts get-caller-identity', 'aws --profile owner sts get-caller-identity',
      'sam deploy --profile other', 'aws sts get-caller-identity --profile', 'export AWS_PROFILE=owner'
    ],
    allow: [
      'aws sts get-caller-identity --profile fake-test-profile', 'aws sts get-caller-identity --profile=fake-beta-profile',
      'AWS_PROFILE=fake-test-profile aws sts get-caller-identity'
    ]
  },
  'stage id': {
    block: [
      'aws cloudformation describe-stacks --stack-name acme-demoapp-prod-Application',
      'aws logs describe-log-groups --log-group-name-prefix /aws/lambda/acme-demoapp-prod-ReadFunction',
      'aws cloudformation describe-stacks --stack-name acme-demoapp-gamma-Pipeline',
      'aws cloudformation describe-stacks --stack-name acme-demoapp-test-Application --stack-name acme-demoapp-p-X'
    ],
    allow: [
      'aws cloudformation describe-stacks --stack-name acme-demoapp-beta-Pipeline',
      'aws cloudformation describe-stacks --stack-name other-app-prod-Pipeline',
      'echo acme-demoapp-prod-Application', 'aws cloudformation describe-stacks --stack-name acme-demoapp-'
    ]
  }
});

describe('decide: block and allow samples for each reason (Requirements 15.3, 15.4, G2)', () => {
  it('lists the seven reasons', () => {
    expect([...REASONS]).toEqual(Object.keys(SAMPLES));
  });

  for (const [reason, { block, allow }] of Object.entries(SAMPLES)) {
    it(`blocks with reason "${reason}"`, () => {
      for (const command of block) {
        expect({ command, reason: reasonOf(command) }).toEqual({ command, reason });
      }
    });

    it(`allows the look-alikes of "${reason}"`, () => {
      for (const command of allow) {
        expect({ command, reason: reasonOf(command) }).toEqual({ command, reason: null });
      }
    });
  }

  it('allows a curl command when no host hash is known', () => {
    expect(reasonOf(`curl https://${HOST}/`, [])).toBeNull();
  });

  it('checks the host against the hashes as written and in lower case', () => {
    expect(decide(`curl https://${HOST.toUpperCase()}/`, VIEW, [HOST_HASH.toUpperCase()]).block).toBe(true);
  });

  it('blocks any --profile when no Stage file gave a profile name', () => {
    const view = { ...VIEW, profiles: [] };
    expect(decide('aws sts get-caller-identity --profile fake-test-profile', view).reason).toBe('profile');
  });

  it('skips the StageId check when no Stage file gave a name prefix', () => {
    const view = { ...VIEW, namePrefixes: [] };
    expect(decide('aws cloudformation describe-stacks --stack-name acme-demoapp-prod-X', view).block).toBe(false);
  });

  it('allows a command that is not a string, and an empty command', () => {
    expect(decide(undefined, VIEW).block).toBe(false);
    expect(decide(42, VIEW).block).toBe(false);
    expect(decide('', VIEW).block).toBe(false);
  });

  it('returns the reason of the first part that is blocked', () => {
    expect(reasonOf('aws ssm get-parameter --name x; cat .env-test')).toBe('aws');
    expect(reasonOf('cat .env-test; aws ssm get-parameter --name x')).toBe('stage file');
  });
});

describe('decide: splitting, quotes, substitutions (Section 17)', () => {
  it('splits at ;  &&  ||  |  and newlines', () => {
    expect(splitCommand('a; b && c || d | e\nf').parts).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    for (const joined of ['echo a; cat .env-test', 'echo a && cat .env-test', 'echo a || cat .env-test',
      'echo a | cat .env-test', 'echo a\ncat .env-test']) {
      expect(reasonOf(joined)).toBe('stage file');
    }
  });

  it('does not split inside single or double quotes', () => {
    expect(splitCommand('echo "a; b" \'c && d\' e').parts).toEqual(['echo "a; b" \'c && d\' e']);
    for (const text of ['echo "a; cat .env-test"', 'echo \'x && git push origin main\'', 'echo "a | aws ssm x"',
      'echo "a || cat .env-beta"', 'echo a\\; cat .env-test', 'echo "line one\ncat .env-test"']) {
      expect({ text, reason: reasonOf(text) }).toEqual({ text, reason: null });
    }
  });

  it('still splits after a closed quote', () => {
    expect(reasonOf('echo "a"; cat .env-test')).toBe('stage file');
    expect(reasonOf('echo \'a\' && git push origin main')).toBe('push');
  });

  it('checks the whole text as one part when a quote is not closed, and the pieces too', () => {
    expect(splitCommand('echo "oops; ls').balanced).toBe(false);
    expect(splitCommand('echo "closed"; ls').balanced).toBe(true);
    expect(reasonOf('cat .env-test; echo "')).toBe('stage file');
    expect(reasonOf('echo "oops; cat .env-test')).toBe('stage file');
    expect(reasonOf('echo hi; aws ssm get-parameter --name x; echo \'')).toBe('aws');
    expect(reasonOf('echo "it\'s fine')).toBeNull();
    expect(reasonOf('ls -la "unclosed')).toBeNull();
  });

  it('tokenizes quotes and escapes into plain words', () => {
    expect(tokenize('git push "origin" \'dev\'')).toEqual(['git', 'push', 'origin', 'dev']);
    expect(tokenize('cat .env-\\test')).toEqual(['cat', '.env-test']);
    expect(tokenize('a "b c" d\\ e')).toEqual(['a', 'b c', 'd e']);
    expect(tokenize('echo ""')).toEqual(['echo', '']);
  });

  it('follows $(...), backticks, sh -c, and eval, to a depth limit', () => {
    expect(reasonOf('echo $(aws ssm get-parameter --name x)')).toBe('aws');
    expect(reasonOf('echo "result: $(git push origin main)"')).toBe('push');
    expect(reasonOf('bash -lc "ls"')).toBeNull();
    expect(reasonOf('bash -c "echo $(cat .env-test)"')).toBe('stage file');
    expect(reasonOf('sh -c "sh -c \\"git push origin main\\""')).toBe('push');
    const deep = `${'bash -c "'.repeat(2)}ls${'"'.repeat(2)}`;
    expect(reasonOf(deep)).toBeNull();
  });

  it('takes the first word after sudo, env, command, time, and timeout <n> as the command', () => {
    for (const command of ['sudo git push origin main', 'env X=1 git push origin main', 'command git push origin main',
      'time git push --force origin dev', 'timeout 30 git push origin main', 'timeout -s KILL 30 git push origin main',
      'env -u HOME sudo -u root git push origin main']) {
      expect({ command, reason: reasonOf(command) }).toEqual({ command, reason: 'push' });
    }
  });

  it('is fast on inputs that are 60 KiB of quotes, substitutions, separators, or long words', () => {
    const size = 60 * 1024;
    const inputs = [
      '"'.repeat(size), '\''.repeat(size), '$('.repeat(size / 2), '`'.repeat(size), ';'.repeat(size), 'a'.repeat(size),
      ' '.repeat(size), '*'.repeat(size), `cat ${'.env-*'.repeat(size / 6)}`, '"$(a)"'.repeat(size / 6),
      `curl ${'a:'.repeat(size / 2)}`, `aws ${'acme-demoapp-'.repeat(size / 14)}`, '\\'.repeat(size)
    ];
    const started = Date.now();
    for (const input of inputs) {
      const decision = decide(input, VIEW, [HOST_HASH]);
      expect(typeof decision.block).toBe('boolean');
    }
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('P7: the hook decides per part (Requirement 15.2)', () => {
  const PARTS = [
    ...SAMPLES['stage file'].block.filter((text) => !text.includes('\n') && !text.includes(';')),
    ...SAMPLES.push.block.slice(0, 8),
    ...SAMPLES.aws.block.slice(0, 6),
    ...SAMPLES.profile.block.slice(0, 3),
    ...SAMPLES['stage file'].allow, ...SAMPLES.push.allow, ...SAMPLES.aws.allow, ...SAMPLES.curl.allow,
    'echo "a; cat .env-test"', 'echo \'x && git push origin main\'', 'echo "a | aws ssm x"', 'echo "a || b"',
    `curl https://${HOST}/mcp/v1`, 'echo $(date)', 'ls -la'
  ];
  const SEPARATORS = [' ; ', ' && ', ' || ', ' | ', '; ', ' &&', '|'];

  it('blocks a joined command if and only if one of its parts is blocked alone, with the first reason', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...PARTS), { minLength: 1, maxLength: 5 }),
        fc.array(fc.constantFrom(...SEPARATORS), { minLength: 5, maxLength: 5 }),
        (parts, separators) => {
          const joined = parts.map((part, index) => (index === 0 ? part : `${separators[index]}${part}`)).join('');
          const alone = parts.map((part) => decide(part, VIEW, [HOST_HASH]));
          const first = alone.find((decision) => decision.block);
          const together = decide(joined, VIEW, [HOST_HASH]);
          expect(together.block).toBe(first !== undefined);
          expect(together.reason).toBe(first?.reason);
        }
      ),
      fcOptions(50)
    );
  });

  it('does not split at a separator inside quotes', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(';', '&&', '||', '|', ' ; ', ' && '),
        fc.constantFrom(...SAMPLES['stage file'].block.slice(0, 5), ...SAMPLES.aws.block.slice(0, 3)),
        fc.constantFrom('"', '\''),
        (separator, blocked, quote) => {
          expect(decide(`echo ${quote}a${separator}${blocked}${quote}`, VIEW, [HOST_HASH]).block).toBe(false);
          expect(decide(`echo ${quote}a${quote}${separator}${blocked}`, VIEW, [HOST_HASH]).block).toBe(true);
        }
      ),
      fcOptions(50)
    );
  });

  it('never throws, ends, and returns a reason from the fixed list for any text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (text) => {
        const decision = decide(text, VIEW, [HOST_HASH]);
        expect(typeof decision.block).toBe('boolean');
        if (decision.block) {
          expect(REASONS).toContain(decision.reason);
          expect(Object.keys(decision).sort()).toEqual(['block', 'reason']);
        }
      }),
      fcOptions(50)
    );
  });
});

// ---------------------------------------------------------------------------------------------
// A temporary project for the tests below

const projects = [];
function track(project) {
  projects.push(project);
  return project;
}
afterEach(() => {
  jest.restoreAllMocks();
  while (projects.length > 0) {
    projects.pop().cleanup();
  }
});

const FAKE_VALUES = ['acme', 'demoapp', 'fake-test-profile', 'fake-beta-profile', '111111111111', '222222222222', HOST];

function manifestOf(project) {
  const loaded = loadManifest({ projectRoot: project.root });
  if (!loaded.ok) {
    throw new Error('test Manifest is not valid');
  }
  return loaded.manifest;
}

function logPath(project) {
  return join(project.root, '.agent-run', 'hook.log');
}

function logLines(project) {
  return existsSync(logPath(project))
    ? readFileSync(logPath(project), 'utf8').split('\n').filter((entry) => entry !== '')
    : [];
}

function eventOf(command) {
  return { session_id: 'fake-session', tool_name: 'shell', tool_input: { command } };
}

function makeContext(project, event, extra = {}) {
  const written = [];
  const ctx = {
    manifest: manifestOf(project),
    bootstrap: { manifestErrors: [], majorMismatch: null },
    projectRoot: project.root,
    stdin: Readable.from([typeof event === 'string' ? event : JSON.stringify(event)]),
    stderr: {
      write: (text) => {
        written.push(String(text));
        return true;
      }
    },
    now: () => 1797416100000,
    reportKitError: (errorClass) => reportHookKitError(project.root, errorClass),
    ...extra
  };
  return { ctx, written };
}

describe('buildHookView: the only Stage-file read of the hook (Section 17, G2)', () => {
  it('reads profiles, StageIds, and name prefixes of each Stage, and the Manifest names', () => {
    const project = track(makeProject());
    const view = buildHookView(manifestOf(project), project.root);
    expect([...view.profiles].sort()).toEqual(['fake-beta-profile', 'fake-test-profile']);
    expect([...view.stageIds].sort()).toEqual(['beta', 'test']);
    expect([...view.namePrefixes]).toEqual(['acme-demoapp-']);
    expect(view.stageFiles).toEqual(['.env-test', '.env-beta']);
    expect(view.stageBranches).toEqual(['test', 'beta']);
    expect(view.pushRemote).toBe('origin');
    expect(view.devBranch).toBe('dev');
    expect(view.neverTouchRemotes).toEqual(['github']);
  });

  it('reads quoted values and an `export` prefix, and ignores values with unsafe characters', () => {
    const project = track(makeProject());
    writeFileSync(project.stageFile('test'), [
      '# a comment', 'export PREFIX="acme"', 'PROJECT_ID=\'demoapp\'', 'STAGE_ID=test', 'PROFILE=bad profile;rm -rf',
      'ACCOUNT_ID=111111111111', ''
    ].join('\n'));
    const view = buildHookView(manifestOf(project), project.root);
    expect([...view.profiles]).toEqual(['fake-beta-profile']);
    expect([...view.stageIds].sort()).toEqual(['beta', 'test']);
    expect([...view.namePrefixes]).toEqual(['acme-demoapp-']);
  });

  it('gives nothing for a file that is missing, a link, or too large', () => {
    const project = track(makeProject());
    unlinkSync(project.stageFile('test'));
    writeFileSync(join(project.root, 'real-beta'), 'PROFILE=fake-beta-profile\n');
    unlinkSync(project.stageFile('beta'));
    symlinkSync(join(project.root, 'real-beta'), project.stageFile('beta'));
    let view = buildHookView(manifestOf(project), project.root);
    expect(view.profiles.size).toBe(0);
    unlinkSync(project.stageFile('beta'));
    writeFileSync(project.stageFile('beta'), `PROFILE=fake-beta-profile\n${'#'.repeat(70 * 1024)}\n`);
    view = buildHookView(manifestOf(project), project.root);
    expect(view.profiles.size).toBe(0);
  });

  it('reads no file outside the project, even if a Manifest object named one', () => {
    // The schema already refuses such a path; this is the second guard, so a stub Manifest is used.
    const project = track(makeProject());
    writeFileSync(join(project.tmp, 'outside-env'), 'PROFILE=outside-profile\n');
    const stub = {
      pushRemote: 'origin',
      devBranch: 'dev',
      neverTouchRemotes: [],
      stageNames: () => ['test', 'beta'],
      stage: (name) => (name === 'test'
        ? { file: '../outside-env', branch: 'test' }
        : { file: '.env-beta', branch: 'beta' })
    };
    const view = buildHookView(stub, project.root);
    expect(view.profiles.has('outside-profile')).toBe(false);
    expect(view.profiles.has('fake-beta-profile')).toBe(true);
  });

  it('feeds decide: the real profiles and StageIds are listed, others are not', () => {
    const project = track(makeProject());
    const view = buildHookView(manifestOf(project), project.root);
    expect(decide('aws sts get-caller-identity --profile fake-test-profile', view).block).toBe(false);
    expect(decide('aws sts get-caller-identity --profile owner', view).reason).toBe('profile');
    expect(decide('aws cloudformation describe-stacks --stack-name acme-demoapp-prod-Pipeline', view).reason).toBe('stage id');
    expect(decide('cat .env-test', view).reason).toBe('stage file');
    expect(decide('git push origin HEAD:refs/heads/beta', view).block).toBe(false);
  });
});

describe('parseEvent', () => {
  it('takes tool_input.command, and key names only for any other event', () => {
    expect(parseEvent({ text: JSON.stringify(eventOf('ls')), truncated: false })).toEqual({ command: 'ls' });
    expect(parseEvent({ text: '{"tool_name":"shell","tool_input":{"cmd":"x"},"a b":1,"x;y":2}', truncated: false }))
      .toEqual({ keys: ['tool_name', 'tool_input'] });
    expect(parseEvent({ text: '{"tool_input":{"command":7}}', truncated: false })).toEqual({ keys: ['tool_input'] });
  });

  it('reports no keys for text that is not an object, and for truncated text', () => {
    for (const text of ['', '{ not json', '[]', 'null', '"x"', '42']) {
      expect(parseEvent({ text, truncated: false })).toEqual({ keys: [] });
    }
    expect(parseEvent({ text: JSON.stringify(eventOf('ls')), truncated: true })).toEqual({ keys: [] });
  });

  it('lists at most 20 key names', () => {
    const event = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`k${index}`, 1]));
    expect(parseEvent({ text: JSON.stringify(event), truncated: false }).keys).toHaveLength(20);
  });
});

describe('runHook in process: the mode table (Section 17, Requirement 15.6)', () => {
  const BLOCKED = Object.fromEntries(Object.entries(SAMPLES).map(([reason, { block }]) => [reason, block[0]]));
  BLOCKED.curl = `curl https://${HOST}/mcp/v1`;

  for (const [reason, command] of Object.entries(BLOCKED)) {
    it(`enforce: exits 2 with one stderr line for "${reason}", and writes no log`, async () => {
      const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
      appendRunRootLine(project.root, 'hosts.sha256', HOST_HASH);
      const { ctx, written } = makeContext(project, eventOf(command));
      expect(await runHook(ctx)).toBe(2);
      expect(written).toEqual([`agent-deploy guard: ${reason}\n`]);
      expect(logLines(project)).toEqual([]);
    });

    it(`observe: exits 0 and logs "would-block ${reason}"`, async () => {
      const project = track(makeProject({ manifest: { hookMode: 'observe' } }));
      appendRunRootLine(project.root, 'hosts.sha256', HOST_HASH);
      const { ctx, written } = makeContext(project, eventOf(command));
      expect(await runHook(ctx)).toBe(0);
      expect(written).toEqual([]);
      expect(logLines(project)).toEqual([`2026-12-16T10:15:00Z would-block ${reason}`]);
    });
  }

  for (const mode of ['enforce', 'observe']) {
    it(`${mode}: exits 0 with no output and no log for an allowed command`, async () => {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      const { ctx, written } = makeContext(project, eventOf('git status --short'));
      expect(await runHook(ctx)).toBe(0);
      expect(written).toEqual([]);
      expect(logLines(project)).toEqual([]);
    });

    it(`${mode}: logs "unparsed <keys>" with key names only when there is no tool_input.command`, async () => {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      const event = { tool_name: 'shell', tool_input: { cmd: 'VALUE-must-not-be-logged' }, 'x;y': 'VALUE-two' };
      const { ctx, written } = makeContext(project, event);
      expect(await runHook(ctx)).toBe(0);
      expect(written).toEqual([]);
      expect(logLines(project)).toEqual(['2026-12-16T10:15:00Z unparsed tool_name tool_input']);
      expect(readFileSync(logPath(project), 'utf8')).not.toContain('VALUE');
    });

    it(`${mode}: logs a bare "unparsed" for input that is not JSON, empty, or longer than 64 KiB`, async () => {
      for (const text of ['not json', '', JSON.stringify(eventOf(`echo ${'a'.repeat(MAX_STDIN_BYTES)}`))]) {
        const project = track(makeProject({ manifest: { hookMode: mode } }));
        const { ctx } = makeContext(project, text);
        expect(await runHook(ctx)).toBe(0);
        expect(logLines(project)).toEqual(['2026-12-16T10:15:00Z unparsed']);
      }
    });
  }

  it('reads at most 64 KiB of stdin', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    let pulled = 0;
    const chunks = (async function* source() {
      for (let index = 0; index < 100; index += 1) {
        pulled += 1;
        yield Buffer.alloc(4096, 0x20);
      }
    }());
    const { ctx } = makeContext(project, '', { stdin: chunks });
    expect(await runHook(ctx)).toBe(0);
    expect(pulled).toBeLessThanOrEqual(MAX_STDIN_BYTES / 4096 + 1);
  });

  it('allows a 60 KiB command quickly and still blocks one that ends with a blocked part', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    const padded = `echo ${'a'.repeat(50 * 1024)}`;
    const started = Date.now();
    const allowed = makeContext(project, eventOf(padded));
    expect(await runHook(allowed.ctx)).toBe(0);
    const blocked = makeContext(project, eventOf(`${padded}; cat .env-test`));
    expect(await runHook(blocked.ctx)).toBe(2);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('never prints or logs a Stage value, a profile, a host, or the command', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'observe' } }));
    appendRunRootLine(project.root, 'hosts.sha256', HOST_HASH);
    const commands = Object.values(BLOCKED).concat([
      'aws sts get-caller-identity --profile fake-beta-profile-evil', `curl https://${HOST}/secret-path-marker`
    ]);
    for (const command of commands) {
      const { ctx, written } = makeContext(project, eventOf(command));
      await runHook(ctx);
      expect(written).toEqual([]);
    }
    const text = readFileSync(logPath(project), 'utf8');
    for (const value of [...FAKE_VALUES, 'secret-path-marker', 'evil']) {
      expect(text).not.toContain(value);
    }
    expect(text.split('\n').filter((entry) => entry !== '')).toHaveLength(commands.length);
    expect(statSync(logPath(project)).mode & 0o777).toBe(0o600);
  });

  it('does not change its decision when the log cannot be written', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'observe' }, gitignore: '.env-*\n' }));
    const { ctx } = makeContext(project, eventOf('cat .env-test'));
    expect(await runHook(ctx)).toBe(0);
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
  });
});

describe('the G6 error path in process', () => {
  const MODES = [['observe', 0, []], ['enforce', 2, ['agent-deploy guard: kit error\n']]];

  for (const [mode, code, stderrLines] of MODES) {
    it(`${mode}: an invalid Manifest is logged as "error manifest" and exits ${code}`, async () => {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
      const { ctx } = makeContext(project, eventOf('ls'), { manifest: null });
      const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      expect(await runHook(ctx)).toBe(code);
      expect(write.mock.calls.map(([text]) => text)).toEqual(stderrLines);
      expect(logLines(project)).toEqual([expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ error manifest$/)]);
    });

    it(`${mode}: a major mismatch is a kit error too`, async () => {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
      const { ctx } = makeContext(project, eventOf('ls'), {
        bootstrap: { manifestErrors: [], majorMismatch: 'kit major mismatch (manifest agent-deploy@2, kit agent-deploy@1)' }
      });
      const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      expect(await runHook(ctx)).toBe(code);
      expect(write.mock.calls.map(([text]) => text)).toEqual(stderrLines);
      expect(logLines(project)).toEqual([expect.stringMatching(/ error manifest$/)]);
    });

    it(`${mode}: an unreadable hosts.sha256 is logged with its class and exits ${code}`, async () => {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      appendRunRootLine(project.root, 'hosts.sha256', HOST_HASH);
      chmodSync(join(project.root, '.agent-run', 'hosts.sha256'), 0o644);
      const { ctx } = makeContext(project, eventOf('ls'));
      const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      expect(await runHook(ctx)).toBe(code);
      expect(write.mock.calls.map(([text]) => text)).toEqual(stderrLines);
      expect(logLines(project)).toEqual([expect.stringMatching(/ error StateError$/)]);
    });
  }

  it('reportHookKitError logs only a plain class name, and creates no .agent-run/', () => {
    const project = track(makeProject({ manifest: { hookMode: 'observe' } }));
    expect(reportHookKitError(project.root, 'checksum')).toBe(0);
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
    mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
    expect(reportHookKitError(project.root, 'bad label with spaces; and VALUE')).toBe(0);
    expect(reportHookKitError(project.root, undefined)).toBe(0);
    expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['error Error', 'error Error']);
    expect(statSync(logPath(project)).mode & 0o777).toBe(0o600);
  });

  it('reportHookKitError reads the mode leniently: only the text enforce blocks', () => {
    const project = track(makeProject());
    const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    writeFileSync(project.manifestPath, '{ not json, "hookMode": "enforce" }');
    expect(reportHookKitError(project.root, 'manifest')).toBe(0);
    writeFileSync(project.manifestPath, JSON.stringify({ hookMode: 'enforce' }));
    expect(reportHookKitError(project.root, 'manifest')).toBe(2);
    writeFileSync(project.manifestPath, JSON.stringify({ hookMode: 'ENFORCE' }));
    expect(reportHookKitError(project.root, 'manifest')).toBe(0);
    unlinkSync(project.manifestPath);
    expect(reportHookKitError(project.root, 'manifest')).toBe(0);
    expect(write).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Through the Shim

function copyKit(project) {
  const kit = join(project.root, '.kiro', 'skills', 'agent-deploy');
  unlinkSync(kit); // the symlink to the real kit
  mkdirSync(kit);
  cpSync(join(KIT_DIR, 'scripts'), join(kit, 'scripts'), { recursive: true });
  cpSync(join(KIT_DIR, 'references'), join(kit, 'references'), { recursive: true });
  writeChecksums(kit);
  return kit;
}

const hookRun = (project, command) => project.run(['local', 'hook'], {
  stdin: typeof command === 'string' ? JSON.stringify(eventOf(command)) : JSON.stringify(command)
});

describe('local hook through the Shim', () => {
  it('enforce: blocks with exit 2 and exactly one stderr line, for every reason, with nothing on stdout', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    appendRunRootLine(project.root, 'hosts.sha256', HOST_HASH);
    const commands = {
      'stage file': 'cat .env-test',
      push: 'git push origin main',
      remote: 'git fetch github',
      aws: 'aws ssm get-parameter --name x',
      curl: `curl https://${HOST}/x`,
      profile: 'aws sts get-caller-identity --profile agent-deploy-hook-marker',
      'stage id': 'aws cloudformation describe-stacks --stack-name acme-demoapp-prod-Pipeline'
    };
    for (const [reason, command] of Object.entries(commands)) {
      const result = await hookRun(project, command);
      expect({ reason, code: result.code, stdout: result.stdout, stderr: result.stderr })
        .toEqual({ reason, code: 2, stdout: '', stderr: `agent-deploy guard: ${reason}\n` });
    }
  }, 120000);

  it('enforce: allows a command with exit 0 and no output, and a project with the hook off stays unchanged', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    const result = await hookRun(project, 'git status --short');
    expect(result).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
  }, 120000);

  it('observe: exits 0 with no output and appends to .agent-run/hook.log at mode 0600', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'observe' } }));
    const first = await hookRun(project, 'aws sts get-caller-identity --profile agent-deploy-hook-marker');
    const second = await hookRun(project, { tool_name: 'shell', tool_input: { cmd: 'x' } });
    const third = await hookRun(project, 'ls');
    for (const result of [first, second, third]) {
      expect(result).toEqual({ code: 0, stdout: '', stderr: '' });
    }
    expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['would-block profile', 'unparsed tool_name tool_input']);
    expect(statSync(logPath(project)).mode & 0o777).toBe(0o600);
    expect(statSync(join(project.root, '.agent-run')).mode & 0o777).toBe(0o700);
  }, 120000);

  it('logs `unparsed` for an empty stdin', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    const result = await project.run(['local', 'hook']);
    expect(result).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['unparsed']);
  }, 120000);

  it('never prints a Stage value, and a blocked run is finished well under the 10 s hook timeout', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    const started = Date.now();
    const result = await hookRun(project, 'cat .env-test');
    const elapsed = Date.now() - started;
    for (const value of FAKE_VALUES) {
      expect(result.stdout + result.stderr).not.toContain(value);
    }
    // Requirement 15.5: finish within the timeout. The 1 s mark of the design is checked in process.
    expect(elapsed).toBeLessThan(5000);
  }, 120000);

  it('G6, enforce: an invalid Manifest exits 2 with the kit error line and logs "error manifest"', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'enforce' } }));
    mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
    writeFileSync(project.manifestPath, JSON.stringify({ kit: 'agent-deploy@1', hookMode: 'enforce' }));
    const result = await hookRun(project, 'ls');
    expect(result).toEqual({ code: 2, stdout: '', stderr: 'agent-deploy guard: kit error\n' });
    expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['error manifest']);
  }, 120000);

  it('G6, observe: an invalid Manifest exits 0 with no output and logs "error manifest"', async () => {
    const project = track(makeProject());
    mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
    writeFileSync(project.manifestPath, '{ not json');
    const result = await hookRun(project, 'cat .env-test');
    expect(result).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['error manifest']);
  }, 120000);

  it('G6: a stale checksum is logged as "error checksum" and exits as the mode says', async () => {
    for (const [mode, code, stderr] of [['observe', 0, ''], ['enforce', 2, 'agent-deploy guard: kit error\n']]) {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      const kit = copyKit(project);
      mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
      writeFileSync(join(kit, 'scripts', 'VERSION'), '1.0.0\n\n');
      const result = await hookRun(project, 'cat .env-test');
      expect({ mode, ...result }).toEqual({ mode, code, stdout: '', stderr });
      expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['error checksum']);
      // A stale checksum still refuses every other operation, as before.
      expect((await project.run(['local', 'refs'])).code).toBe(3);
    }
  }, 120000);

  it('G6: a hook script that does not load is logged with its class and exits as the mode says', async () => {
    for (const [mode, code, stderr] of [['observe', 0, ''], ['enforce', 2, 'agent-deploy guard: kit error\n']]) {
      const project = track(makeProject({ manifest: { hookMode: mode } }));
      const kit = copyKit(project);
      mkdirSync(join(project.root, '.agent-run'), { mode: 0o700 });
      writeFileSync(join(kit, 'scripts', 'hooks', 'pretooluse-guard.mjs'), 'export const broken = ;\n');
      writeChecksums(kit);
      const result = await hookRun(project, 'ls');
      expect({ mode, ...result }).toEqual({ mode, code, stdout: '', stderr });
      expect(logLines(project).map((entry) => entry.slice(21))).toEqual(['error SyntaxError']);
    }
  }, 120000);

  it('G6: no .agent-run/ directory is created for a kit error', async () => {
    const project = track(makeProject({ manifest: { hookMode: 'observe' } }));
    writeFileSync(project.manifestPath, '{ not json');
    expect((await hookRun(project, 'ls')).code).toBe(0);
    expect(existsSync(join(project.root, '.agent-run'))).toBe(false);
  }, 120000);
});
