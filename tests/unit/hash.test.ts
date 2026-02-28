import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { computeHash, computeFileHash, computeCanonicalHash, computeDeepContractHash } from '../../src/core/hash.js';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const TMP = join(import.meta.dirname, '..', '.tmp-hash');

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('hash', () => {
  it('computes deterministic SHA-256 from string', () => {
    const a = computeHash('hello world');
    const b = computeHash('hello world');
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
  });

  it('produces different hashes for different input', () => {
    expect(computeHash('a')).not.toBe(computeHash('b'));
  });

  it('computes file hash', async () => {
    const fp = join(TMP, 'test.txt');
    await writeFile(fp, 'test content');
    const hash = await computeFileHash(fp);
    expect(hash).toHaveLength(64);
    const hash2 = await computeFileHash(fp);
    expect(hash).toBe(hash2);
  });
});

describe('canonical hash', () => {
  it('produces same hash for JSON with reordered keys (OpenAPI)', () => {
    const a = JSON.stringify({ z: 1, a: 2, m: { c: 3, b: 4 } });
    const b = JSON.stringify({ a: 2, m: { b: 4, c: 3 }, z: 1 });
    expect(computeCanonicalHash(a, 'openapi')).toBe(computeCanonicalHash(b, 'openapi'));
  });

  it('produces same hash for YAML vs JSON OpenAPI with same content', () => {
    const jsonContent = JSON.stringify({ openapi: '3.0.0', info: { title: 'Test', version: '1.0' } });
    const yamlContent = 'openapi: "3.0.0"\ninfo:\n  title: Test\n  version: "1.0"\n';
    expect(computeCanonicalHash(jsonContent, 'openapi')).toBe(computeCanonicalHash(yamlContent, 'openapi'));
  });

  it('produces same hash for GraphQL with different whitespace', () => {
    const a = 'type Query {\n  hello: String\n}';
    const b = 'type   Query  {   hello:   String  }';
    expect(computeCanonicalHash(a, 'graphql')).toBe(computeCanonicalHash(b, 'graphql'));
  });

  it('produces same hash for GraphQL ignoring comments', () => {
    const a = '# This is a comment\ntype Query { hello: String }';
    const b = 'type Query { hello: String }';
    expect(computeCanonicalHash(a, 'graphql')).toBe(computeCanonicalHash(b, 'graphql'));
  });

  it('produces different hash for different content', () => {
    const a = JSON.stringify({ openapi: '3.0.0' });
    const b = JSON.stringify({ openapi: '3.1.0' });
    expect(computeCanonicalHash(a, 'openapi')).not.toBe(computeCanonicalHash(b, 'openapi'));
  });

  it('protobuf/trpc hash raw content (whitespace-sensitive)', () => {
    const a = 'syntax = "proto3";';
    const b = 'syntax  =  "proto3";';
    expect(computeCanonicalHash(a, 'protobuf')).not.toBe(computeCanonicalHash(b, 'protobuf'));
  });
});

describe('deep contract hash', () => {
  it('includes referenced files in the hash', async () => {
    const main = join(TMP, 'main.json');
    const ref = join(TMP, 'ref.json');
    await writeFile(main, '{"main": true}');
    await writeFile(ref, '{"ref": true}');

    const hashWithRef = await computeDeepContractHash(main, 'openapi', [ref]);
    const hashWithout = await computeDeepContractHash(main, 'openapi', []);
    expect(hashWithRef).not.toBe(hashWithout);
  });

  it('hash changes when referenced file changes', async () => {
    const main = join(TMP, 'main2.json');
    const ref = join(TMP, 'ref2.json');
    await writeFile(main, '{"main": true}');
    await writeFile(ref, '{"version": 1}');

    const hash1 = await computeDeepContractHash(main, 'openapi', [ref]);

    await writeFile(ref, '{"version": 2}');
    const hash2 = await computeDeepContractHash(main, 'openapi', [ref]);

    expect(hash1).not.toBe(hash2);
  });

  it('is deterministic with multiple refs regardless of order', async () => {
    const main = join(TMP, 'main3.json');
    const refA = join(TMP, 'refA.json');
    const refB = join(TMP, 'refB.json');
    await writeFile(main, '{"main": true}');
    await writeFile(refA, '{"a": true}');
    await writeFile(refB, '{"b": true}');

    const hash1 = await computeDeepContractHash(main, 'openapi', [refA, refB]);
    const hash2 = await computeDeepContractHash(main, 'openapi', [refB, refA]);
    expect(hash1).toBe(hash2);
  });
});
