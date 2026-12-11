/**
 * Gate probe (0-0-8-prune-tests-and-ensure-automation, Requirement 4).
 *
 * Fails on purpose to show that a failing Lambda test stops the Build stage.
 * The next commit of this spec reverts it.
 */
describe('Build-loop gate probe', () => {
  it('fails on purpose', () => {
    expect('gate probe').toBe('a failing test that stops the Build stage');
  });
});
