# Remove the unqualified Read Lambda permission

The plan now applies the Jest process guard to every Jest invocation: the baseline suite, the red GUARD run, the green GUARD run, and the final full suite. The testing strategy defines L5a immediately before every run and L5b after each run, while tasks 1, 3, 5, and 7 place those checks around their corresponding commands. **Watch for:** the prior process-check finding is **confirmed resolved**; implementation must record each L5a and L5b result in `VERIFICATION.md` as specified.

**Verdict**: APPROVED

## High-level view

`design.md` makes L5a a precondition for every Jest run and L5b a postcondition for each run. `tasks.md` applies that lifecycle to the baseline, red, green, and final suite commands without changing the direct Jest invocation or introducing a recursive test-run path.

<details>
<summary>Issues (0)</summary>

No unresolved blocking findings.

</details>

<details>
<summary>Details</summary>

### Jest lifecycle checks cover every planned run

**Confidence: confirmed.** The testing strategy in [design.md](design.md#testing-strategy) defines L5a as `pgrep -af jest || echo "no jest processes"` before every Jest run and L5b after each run. Tasks 1.4–1.5 surround the baseline full suite, tasks 3.1 and 3.3 surround the red GUARD run, tasks 5.1–5.2 surround the green GUARD run, and tasks 7.2–7.3 surround the final full suite. This resolves the prior finding that only the baseline had an explicit pre-run check.

The test counts remain consistent: T7 plus 16 flagged and 5 accepted fixtures adds 22 tests, and the red run expects T1–T6 and the 21 fixture tests to pass before T7 fails.

</details>

<details>
<summary>File map</summary>

- [design.md](design.md): defines L5a before every Jest run and L5b after each run in the testing strategy.
- [tasks.md](tasks.md): places L5a/L5b around the baseline suite and the red, green, and final validation runs.
- [requirements.md](requirements.md): defines the Requirement 5.5 process-check obligation.

Full review input: the current `design.md`, `tasks.md`, `requirements.md`, and prior `REVIEW.md` finding.

</details>
