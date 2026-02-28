import type { CheckContext, CheckResult } from '../types/index.js';

export async function checkExceptions(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  const exceptions = ctx.config.exceptions ?? [];

  if (exceptions.length === 0) {
    return {
      check: 'exceptions',
      status: 'GREEN',
      evidence: 'No exceptions declared',
      durationMs: performance.now() - start,
    };
  }

  const violations: string[] = [];

  for (const exc of exceptions) {
    if (!exc.reason || exc.reason.trim() === '') {
      violations.push(`Exception for ${exc.check}/${exc.surface}: missing reason`);
    }
    if (!exc.owner || exc.owner.trim() === '') {
      violations.push(`Exception for ${exc.check}/${exc.surface}: missing owner`);
    }
    if (!exc.expiry || exc.expiry.trim() === '') {
      violations.push(`Exception for ${exc.check}/${exc.surface}: missing expiry (no expiry = RED)`);
    } else {
      const expiryDate = new Date(exc.expiry);
      if (isNaN(expiryDate.getTime())) {
        violations.push(`Exception for ${exc.check}/${exc.surface}: invalid expiry date "${exc.expiry}"`);
      } else if (expiryDate <= new Date()) {
        violations.push(`Exception for ${exc.check}/${exc.surface}: expired on ${exc.expiry}`);
      }
    }
  }

  if (violations.length > 0) {
    return {
      check: 'exceptions',
      status: 'RED',
      evidence: violations.join('\n'),
      reason: `${violations.length} exception violation(s)`,
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'exceptions',
    status: 'GREEN',
    evidence: `${exceptions.length} exception(s) valid: all have reason, owner, and future expiry`,
    durationMs: performance.now() - start,
  };
}
