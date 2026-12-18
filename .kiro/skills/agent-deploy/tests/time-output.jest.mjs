// Tests for lib/time.mjs and lib/output.mjs (task 1.2, Requirements 1.6, 5.5).
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fc from 'fast-check';
import {
  EXIT_OK, EXIT_REFUSED, EXIT_SETUP, EXIT_STOP, exitOk, exitRefused, exitSetup, exitStop,
  kv, line, refused, setExitHandler, setMask, stop, warn
} from '../scripts/lib/output.mjs';
import { RUN_ID_PATTERN, formatUtc, makeRunId, parseTime } from '../scripts/lib/time.mjs';

describe('time', () => {
  it('parses Z, +00:00, and epoch milliseconds to the same value', () => {
    expect(parseTime('2026-12-16T10:15:00Z')).toBe(1797416100000);
    expect(parseTime('2026-12-16T10:15:00+00:00')).toBe(1797416100000);
    expect(parseTime('1797416100000')).toBe(1797416100000);
  });

  it('returns null for other offsets, impossible dates, and non-strings', () => {
    for (const value of ['2026-12-16T10:15:00+01:00', '2026-02-30T00:00:00Z', '2026-12-16T25:00:00Z', '2026-12-16T10:15:00', 'x', '', null, undefined, 5]) {
      expect(parseTime(value)).toBeNull();
    }
  });

  it('formats UTC without milliseconds', () => {
    expect(formatUtc(1797416100999)).toBe('2026-12-16T10:15:00Z');
    expect(formatUtc(0)).toBe('1970-01-01T00:00:00Z');
    expect(() => formatUtc(Number.NaN)).toThrow(RangeError);
    expect(() => formatUtc(8.64e15 + 1)).toThrow(RangeError);
  });

  it('builds Run IDs as YYYYMMDDtHHMMSSz', () => {
    expect(makeRunId(1797416100000)).toBe('20261216t101500z');
    expect(RUN_ID_PATTERN.test(makeRunId())).toBe(true);
  });

  it('round-trips any time in the 13-digit range through both text forms', () => {
    const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
    fc.assert(
      fc.property(fc.integer({ min: 1e12, max: 9999999999999 }), (ms) => {
        const whole = ms - (ms % 1000);
        return parseTime(formatUtc(ms)) === whole
          && parseTime(formatUtc(ms).replace('Z', '+00:00')) === whole
          && RUN_ID_PATTERN.test(makeRunId(ms));
      }),
      { numRuns: 50, seed, verbose: 1 }
    );
  });
});

describe('output', () => {
  afterEach(() => {
    setMask(null);
    setExitHandler(null);
    jest.restoreAllMocks();
  });

  function capture() {
    const out = [];
    const err = [];
    const sink = (target) => (text) => {
      target.push(String(text));
      return true;
    };
    jest.spyOn(process.stdout, 'write').mockImplementation(sink(out));
    jest.spyOn(process.stderr, 'write').mockImplementation(sink(err));
    return { out, err };
  }

  it('writes lines to stdout, and WARN and STOP lines to stderr', () => {
    const { out, err } = capture();
    line('idle');
    refused('argument 2: sha');
    kv({ stage: 'test', count: 3, empty: null });
    warn('stale lock removed');
    stop('busy test');
    expect(out).toEqual(['idle\n', 'refused: argument 2: sha\n', 'stage=test\n', 'count=3\n', 'empty=\n']);
    expect(err).toEqual(['WARN: stale lock removed\n', 'STOP: busy test\n']);
  });

  it('passes every line through the mask, prefixes included, and restores the identity', () => {
    const { out, err } = capture();
    setMask((text) => text.replaceAll('hunter2', '${PASSWORD}'));
    line('value hunter2');
    kv({ key: 'hunter2' });
    refused('hunter2');
    warn('hunter2');
    stop('hunter2');
    expect(out).toEqual(['value ${PASSWORD}\n', 'key=${PASSWORD}\n', 'refused: ${PASSWORD}\n']);
    expect(err).toEqual(['WARN: ${PASSWORD}\n', 'STOP: ${PASSWORD}\n']);
    setMask(null);
    line('hunter2');
    expect(out.at(-1)).toBe('hunter2\n');
  });

  it('exits with codes 0 to 3', () => {
    const codes = [];
    setExitHandler((code) => codes.push(code));
    exitOk();
    exitStop();
    exitRefused();
    exitSetup();
    expect(codes).toEqual([0, 1, 2, 3]);
    expect([EXIT_OK, EXIT_STOP, EXIT_REFUSED, EXIT_SETUP]).toEqual([0, 1, 2, 3]);
  });
});
