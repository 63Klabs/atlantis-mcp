// The Stage checks of `local preflight` that need a Stage's AWS layer and Secrets (design.md
// Section 15, Requirement 10.2.8): the account check, template versions, Secret references, and
// one idle poll. It runs as the hidden child `ad __preflight <stage>`, so each Stage is isolated
// as in Section 14.
//
// Output, on stdout, one protocol line per check:
//   ok|WARN|STOP <check>[: <detail>]
// where `<check>` is `account`, `templates`, `secrets`, or `idle`. The parent (lib/preflight.mjs)
// reads these lines and prints its own report. A line holds names, versions, and counts, never a
// Stage value or a Secret value.
import { AwsCallError } from './aws.mjs';
import { compareTemplateVersion, findTemplateVersion } from './naming.mjs';
import { EXIT_OK, EXIT_STOP, line } from './output.mjs';
import { SecretError } from './secrets.mjs';

const TEMPLATE_SLOTS = Object.freeze(['pipeline', 'network', 'storage']);
const LEVEL_ORDER = Object.freeze({ ok: 0, WARN: 1, STOP: 2 });

function worst(first, second) {
  return LEVEL_ORDER[second] > LEVEL_ORDER[first] ? second : first;
}

// The template version of each stack the Manifest names a template for (Requirement 6.7).
async function checkTemplates(ctx) {
  let level = 'ok';
  const parts = [];
  for (const slot of TEMPLATE_SLOTS) {
    const reference = ctx.manifest.templates[slot];
    if (reference === undefined) {
      continue;
    }
    const stackName = ctx.naming.value(`${slot}Stack`);
    let answer;
    try {
      answer = await ctx.aws.call('core', 'cloudformation', 'describe-stacks',
        ['--stack-name', stackName], { query: 'Stacks[0].[Description,Tags]' });
    } catch (error) {
      if (!(error instanceof AwsCallError)) {
        throw error;
      }
      // A missing stack is reported by `names`; any other failure is this check's failure.
      level = worst(level, error.code === 'ValidationError' ? 'WARN' : 'STOP');
      parts.push(`${reference}: ${error.code === 'ValidationError' ? 'stack not found' : error.stopText}`);
      continue;
    }
    const [description, tags] = Array.isArray(answer) ? answer : [null, null];
    const result = compareTemplateVersion(reference, findTemplateVersion(description, tags));
    level = worst(level, result.level === 'warn' ? 'WARN' : result.level === 'stop' ? 'STOP' : 'ok');
    parts.push(`${reference}: ${result.line.replace(/^ok: /, '')}`);
  }
  line(`${level} templates: ${parts.length === 0 ? 'none' : parts.join('; ')}`);
  return level === 'STOP';
}

// Every Secret reference resolves. `withSecret` registers the value with the masker only while it
// holds it and returns nothing here, so no value is printed or kept.
async function checkSecrets(ctx) {
  const failures = [];
  const names = [...ctx.stage.references.keys()];
  for (const name of names) {
    try {
      await ctx.withSecret(name, async () => true);
    } catch (error) {
      if (!(error instanceof SecretError)) {
        throw error;
      }
      failures.push(error.stopText);
    }
  }
  if (failures.length === 0) {
    line(`ok secrets: ${names.length === 0 ? 'none' : `${names.length} resolved`}`);
    return false;
  }
  line(`STOP secrets: ${failures.join('; ')}`);
  return true;
}

/**
 * The Stage checks that need the Stage's AWS layer. It prints `ok account` first (the Stage
 * pre-checks of ad.mjs, which include the account check, passed before this runs), then one line
 * each for `templates`, `secrets`, and `idle`.
 *
 * @param {Object} ctx - The operation context built by ad.mjs (`aws`, `naming`, `stage`, `manifest`, `withSecret`)
 * @param {Object} deps - Collaborators
 * @param {function(): Promise<number>} deps.idleCheck - One idle check (core's `idleChecks` with one poll); `0` when idle
 * @returns {Promise<number>} `0`, or `1` when any line is `STOP`
 * @throws {AwsCallError} When a call fails in a way the checks do not map to a line
 * @example
 * const code = await runStageChecks(ctx, { idleCheck: () => idleChecks(ctx, 1) });
 */
export async function runStageChecks(ctx, { idleCheck }) {
  line('ok account');
  let failed = await checkTemplates(ctx);
  failed = await checkSecrets(ctx) || failed;
  if (await idleCheck() === EXIT_OK) {
    line('ok idle');
  } else {
    line('STOP idle: pipeline busy');
    failed = true;
  }
  return failed ? EXIT_STOP : EXIT_OK;
}
