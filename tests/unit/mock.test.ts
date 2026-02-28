import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runMockServer } from '../../src/commands/mock.js';

const TMP = join(import.meta.dirname, '..', '.tmp-mock');

describe('mock command', () => {
  beforeEach(async () => {
    await rm(TMP, { recursive: true, force: true });
    await mkdir(TMP, { recursive: true });
  });

  it('exits with error for unsupported format (trpc)', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await runMockServer(join(TMP, 'contract.ts'), 'trpc', 4010);

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('not yet supported'));
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
    consoleSpy.mockRestore();
  });

  it('exits with error for unsupported format (protobuf)', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await runMockServer(join(TMP, 'api.proto'), 'protobuf', 4010);

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('not yet supported'));
    expect(exitSpy).toHaveBeenCalledWith(1);
    exitSpy.mockRestore();
    consoleSpy.mockRestore();
  });
});
