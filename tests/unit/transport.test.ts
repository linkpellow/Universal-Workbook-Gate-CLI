import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveHeaders, buildUrl, TransportError } from '../../src/transport/index.js';

describe('transport', () => {
  describe('buildUrl', () => {
    it('joins base_url and endpoint', () => {
      expect(buildUrl('https://api.example.com', '/meta/contract')).toBe('https://api.example.com/meta/contract');
    });

    it('strips trailing slash from base_url', () => {
      expect(buildUrl('https://api.example.com/', '/meta/contract')).toBe('https://api.example.com/meta/contract');
    });

    it('adds leading slash to endpoint if missing', () => {
      expect(buildUrl('https://api.example.com', 'meta/contract')).toBe('https://api.example.com/meta/contract');
    });
  });

  describe('resolveHeaders', () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it('resolves environment variables in header values', () => {
      process.env.MY_TOKEN = 'secret123';
      const result = resolveHeaders({ Authorization: 'Bearer $MY_TOKEN' });
      expect(result.Authorization).toBe('Bearer secret123');
    });

    it('passes through headers without env vars', () => {
      const result = resolveHeaders({ 'Content-Type': 'application/json' });
      expect(result['Content-Type']).toBe('application/json');
    });

    it('throws TransportError for unset env var', () => {
      delete process.env.MISSING_VAR;
      expect(() => resolveHeaders({ Authorization: 'Bearer $MISSING_VAR' })).toThrow(TransportError);
      try {
        resolveHeaders({ Authorization: 'Bearer $MISSING_VAR' });
      } catch (err) {
        expect(err).toBeInstanceOf(TransportError);
        expect((err as TransportError).message).toContain('$MISSING_VAR');
        expect((err as TransportError).message).toContain('not set');
      }
    });

    it('resolves multiple env vars in one value', () => {
      process.env.HOST = 'example.com';
      process.env.PORT = '8080';
      const result = resolveHeaders({ 'X-Target': '$HOST:$PORT' });
      expect(result['X-Target']).toBe('example.com:8080');
    });
  });
});
