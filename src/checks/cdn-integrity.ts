import type { CheckContext, CheckResult } from '../types/index.js';
import { fetchWithTransport, TransportError } from '../transport/index.js';

const SCRIPT_SRC_REGEX = /<script[^>]+src=["']([^"']+)["']/gi;

function resolveScriptUrl(scriptSrc: string, entryUrl: string): string {
  if (scriptSrc.startsWith('http://') || scriptSrc.startsWith('https://')) {
    return scriptSrc;
  }
  try {
    const base = new URL(entryUrl);
    return new URL(scriptSrc, base).href;
  } catch {
    return scriptSrc;
  }
}

function extractScriptUrls(html: string): string[] {
  const urls: string[] = [];
  let match: RegExpExecArray | null;
  SCRIPT_SRC_REGEX.lastIndex = 0;
  while ((match = SCRIPT_SRC_REGEX.exec(html)) !== null) {
    const src = match[1].trim();
    if (src && !src.startsWith('data:') && !src.startsWith('blob:')) {
      urls.push(src);
    }
  }
  return urls;
}

export async function checkCdnIntegrity(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  if (!ctx.contractHash) {
    return {
      check: 'cdn-integrity',
      status: 'RED',
      evidence: 'Contract hash not available',
      reason: 'Cannot verify CDN integrity without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const frontendEntry = Object.entries(ctx.config.surfaces).find(
    ([, s]) => s.type === 'frontend' && s.build_manifest,
  );

  if (!frontendEntry) {
    return {
      check: 'cdn-integrity',
      status: 'GREEN',
      evidence: 'No frontend surface with build_manifest configured — CDN check skipped',
      durationMs: performance.now() - start,
    };
  }

  const [, frontendSurface] = frontendEntry;
  const buildManifest = frontendSurface.build_manifest!;

  let html: string;
  try {
    const transport = buildManifest.transport;
    const resp = await fetchWithTransport(buildManifest.entry_url, transport);
    if (!resp.ok) {
      return {
        check: 'cdn-integrity',
        status: 'RED',
        evidence: `Entry URL returned ${resp.status}: ${buildManifest.entry_url}`,
        reason: 'Cannot fetch frontend entry HTML',
        durationMs: performance.now() - start,
      };
    }
    html = await resp.text();
  } catch (err) {
    if (err instanceof TransportError) {
      return {
        check: 'cdn-integrity',
        status: 'RED',
        evidence: err.message,
        reason: 'Transport error fetching entry HTML',
        durationMs: performance.now() - start,
      };
    }
    return {
      check: 'cdn-integrity',
      status: 'RED',
      evidence: `Failed to fetch entry HTML: ${String(err)}`,
      reason: 'Entry URL unreachable',
      durationMs: performance.now() - start,
    };
  }

  const scriptUrls = extractScriptUrls(html);

  if (scriptUrls.length === 0) {
    return {
      check: 'cdn-integrity',
      status: 'RED',
      evidence: 'No script tags with src found in entry HTML',
      reason: 'Cannot verify bundle integrity — no scripts to check',
      durationMs: performance.now() - start,
    };
  }

  const transport = buildManifest.transport;
  const missing: string[] = [];

  for (const src of scriptUrls) {
    const fullUrl = resolveScriptUrl(src, buildManifest.entry_url);

    let scriptContent: string;
    try {
      const resp = await fetchWithTransport(fullUrl, transport);
      if (!resp.ok) {
        missing.push(`${src} (HTTP ${resp.status})`);
        continue;
      }
      scriptContent = await resp.text();
    } catch (err) {
      missing.push(`${src} (fetch failed: ${String(err)})`);
      continue;
    }

    const containsHash = scriptContent.includes(ctx.contractHash);
    if (!containsHash) {
      missing.push(src);
    }
  }

  if (missing.length > 0) {
    return {
      check: 'cdn-integrity',
      status: 'RED',
      evidence: `Script(s) missing contract_hash: ${missing.join('; ')}`,
      reason: 'Live bundles do not contain expected contract hash — CDN drift or stale cache',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'cdn-integrity',
    status: 'GREEN',
    evidence: `All ${scriptUrls.length} script(s) contain contract_hash=${ctx.contractHash}`,
    durationMs: performance.now() - start,
  };
}
