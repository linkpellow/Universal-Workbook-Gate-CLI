import type { GateResult } from '../types/index.js';

/**
 * POST failure evidence to a remediation webhook when the gate returns RED.
 * Used for triggering rollbacks, circuit breakers, or alerting.
 * Does not change exit behavior; logs warning on failure.
 */
export async function postRemediationWebhook(
  gate: GateResult,
  webhookUrl: string,
): Promise<void> {
  const failedChecks = gate.results
    .filter(r => r.status === 'RED')
    .map(r => ({
      check: r.check,
      reason: r.reason ?? '',
      evidence: r.evidence,
    }));

  const payload = {
    verdict: gate.verdict,
    phase: gate.phase,
    contract_hash: gate.contractHash ?? null,
    timestamp: gate.timestamp,
    failed_checks: failedChecks,
    total_checks: gate.results.length,
    failed_count: failedChecks.length,
  };

  try {
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) {
      console.error(`[workbook] Remediation webhook returned ${resp.status}: ${resp.statusText}`);
    }
  } catch (err) {
    console.error(`[workbook] Remediation webhook failed: ${String(err)}`);
  }
}
