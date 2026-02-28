import type { ObservabilityConfig } from '../types/index.js';

/**
 * Build deep-links to observability tools (Datadog, Splunk) filtered by contract_hash.
 * When the gate returns RED, these links help reduce MTTR by jumping directly to relevant logs.
 */
export function buildLogDeepLinks(
  contractHash: string,
  observability: ObservabilityConfig | undefined,
): string[] {
  if (!observability || !contractHash) return [];

  const links: string[] = [];
  const queryValue = `contract_hash:${contractHash}`;

  if (observability.datadog) {
    const param = observability.datadog.query_param ?? 'query';
    const sep = observability.datadog.base_url.includes('?') ? '&' : '?';
    links.push(`${observability.datadog.base_url}${sep}${param}=${encodeURIComponent(queryValue)}`);
  }

  if (observability.splunk) {
    const param = observability.splunk.query_param ?? 'q';
    const sep = observability.splunk.base_url.includes('?') ? '&' : '?';
    links.push(`${observability.splunk.base_url}${sep}${param}=${encodeURIComponent(queryValue)}`);
  }

  return links;
}
