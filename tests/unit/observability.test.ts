import { describe, it, expect } from 'vitest';
import { buildLogDeepLinks } from '../../src/core/observability.js';

describe('observability', () => {
  describe('buildLogDeepLinks', () => {
    it('returns empty array when observability not configured', () => {
      const links = buildLogDeepLinks('abc123', undefined);
      expect(links).toEqual([]);
    });

    it('returns empty array when contractHash empty', () => {
      const links = buildLogDeepLinks('', {
        datadog: { base_url: 'https://app.datadoghq.com/logs' },
      });
      expect(links).toEqual([]);
    });

    it('builds Datadog link with default query param', () => {
      const links = buildLogDeepLinks('sha256:abc123', {
        datadog: { base_url: 'https://app.datadoghq.com/logs' },
      });
      expect(links).toHaveLength(1);
      expect(links[0]).toContain('app.datadoghq.com');
      expect(links[0]).toContain('contract_hash%3Asha256%3Aabc123');
    });

    it('builds Splunk link with custom query param', () => {
      const links = buildLogDeepLinks('hash123', {
        splunk: {
          base_url: 'https://splunk.example.com/search',
          query_param: 'q',
        },
      });
      expect(links).toHaveLength(1);
      expect(links[0]).toContain('splunk.example.com');
      expect(links[0]).toContain('q=');
      expect(links[0]).toContain('contract_hash%3Ahash123');
    });

    it('builds both Datadog and Splunk links when both configured', () => {
      const links = buildLogDeepLinks('xyz', {
        datadog: { base_url: 'https://app.datadoghq.com/logs' },
        splunk: { base_url: 'https://splunk.example.com/search' },
      });
      expect(links).toHaveLength(2);
      expect(links[0]).toContain('datadoghq');
      expect(links[1]).toContain('splunk');
    });
  });
});
