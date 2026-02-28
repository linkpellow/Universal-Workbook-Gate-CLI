import { describe, it, expect } from 'vitest';
import { computeVerdict, buildGateResult } from '../../src/core/verdict.js';
import type { CheckResult } from '../../src/types/index.js';

const green = (check: string): CheckResult => ({
  check,
  status: 'GREEN',
  evidence: 'ok',
  durationMs: 1,
});

const red = (check: string): CheckResult => ({
  check,
  status: 'RED',
  evidence: 'fail',
  reason: 'broken',
  durationMs: 1,
});

describe('verdict', () => {
  it('returns RED for empty results (no evidence = RED)', () => {
    expect(computeVerdict([])).toBe('RED');
  });

  it('returns GREEN when all checks green', () => {
    expect(computeVerdict([green('a'), green('b')])).toBe('GREEN');
  });

  it('returns RED when any check is red', () => {
    expect(computeVerdict([green('a'), red('b')])).toBe('RED');
  });

  it('returns RED when all checks are red', () => {
    expect(computeVerdict([red('a'), red('b')])).toBe('RED');
  });

  it('buildGateResult includes phase and timestamp', () => {
    const results = [green('a')];
    const gate = buildGateResult('ci', results, 'abc123');
    expect(gate.phase).toBe('ci');
    expect(gate.verdict).toBe('GREEN');
    expect(gate.contractHash).toBe('abc123');
    expect(gate.timestamp).toBeTruthy();
    expect(gate.results).toBe(results);
  });
});
