import https from 'node:https';
import { readFileSync } from 'node:fs';
import type { TransportConfig } from '../types/index.js';

export class TransportError extends Error {
  constructor(message: string, public readonly cause?: string) {
    super(message);
    this.name = 'TransportError';
  }
}

function resolveEnvVars(value: string): string {
  return value.replace(/\$([A-Z_][A-Z0-9_]*)/g, (_match, varName: string) => {
    const envVal = process.env[varName];
    if (envVal === undefined) {
      throw new TransportError(
        `Environment variable $${varName} not set — cannot authenticate to surface`,
        varName,
      );
    }
    return envVal;
  });
}

export function resolveHeaders(headers: Record<string, string>): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    resolved[key] = resolveEnvVars(value);
  }
  return resolved;
}

export function buildUrl(baseUrl: string, endpoint: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  return `${base}${path}`;
}

export async function transportFetch(
  url: string,
  transport: TransportConfig | undefined,
  endpoint: string,
): Promise<Response> {
  let fullUrl: string;
  const init: RequestInit = {};

  if (transport) {
    fullUrl = buildUrl(transport.base_url, endpoint);

    if (transport.headers) {
      init.headers = resolveHeaders(transport.headers);
    }

    init.signal = AbortSignal.timeout(transport.timeout_ms);
  } else {
    fullUrl = url;
    init.signal = AbortSignal.timeout(10000);
  }

  return fetch(fullUrl, init);
}

export async function fetchWithTransport(
  url: string,
  transport?: Pick<TransportConfig, 'headers' | 'timeout_ms'>,
): Promise<Response> {
  const init: RequestInit = {};
  if (transport?.headers) {
    init.headers = resolveHeaders(transport.headers);
  }
  init.signal = AbortSignal.timeout(transport?.timeout_ms ?? 10000);
  return fetch(url, init);
}
