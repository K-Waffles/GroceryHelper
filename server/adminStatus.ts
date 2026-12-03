/**
 * Local admin dashboard support: an in-memory log of AI requests and a live status snapshot
 * of the app server, the on-device model (Ollama) and the Cloudflare quick tunnel.
 *
 * Nothing here is persisted, and no receipt photos or receipt contents are recorded.
 * The dashboard is only served to requests made on this computer (see isLocalAdminRequest).
 */
import { promises as dns } from 'node:dns';
import type { Request, Response } from 'express';
import { getOllamaBaseUrl, getProviderCatalog } from './aiRouter.ts';
import { getModelControlState, sameOllamaModel } from './modelControl.ts';
import { getTunnelControlState, isOllamaStarting } from './serviceControl.ts';

export type RequestSource = 'this computer' | 'local network' | 'tunnel';

interface LogEvent {
  id: number;
  time: string;
  kind: string;
  source: RequestSource;
  status: 'running' | 'ok' | 'error';
  ms: number | null;
  detail: string;
}

const MAX_EVENTS = 200;
const events: LogEvent[] = [];
let nextId = 1;
const startedAt = Date.now();

function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '::1' || address === '127.0.0.1' || address === '::ffff:127.0.0.1';
}

/** cloudflared connects from this computer, so tunnel traffic is identified by Cloudflare's headers. */
function isTunnelRequest(req: Request): boolean {
  return Boolean(req.get('cf-connecting-ip') || req.get('cf-ray'));
}

export function requestSource(req: Request): RequestSource {
  if (isTunnelRequest(req)) return 'tunnel';
  return isLoopback(req.socket.remoteAddress) ? 'this computer' : 'local network';
}

/** True only for a browser on this computer opening http://localhost:<port>/admin directly. */
export function isLocalAdminRequest(req: Request): boolean {
  if (isTunnelRequest(req) || !isLoopback(req.socket.remoteAddress)) return false;
  const host = (req.get('host') ?? '').replace(/:\d+$/, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function clock(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour12: false });
}

/**
 * Start tracking one AI request. Logs a "running" entry now; call done()/fail() when finished.
 * If the client disconnects first, the entry is marked as an error.
 */
export function trackRequest(req: Request, res: Response, kind: string) {
  const event: LogEvent = {
    id: nextId++,
    time: new Date().toISOString(),
    kind,
    source: requestSource(req),
    status: 'running',
    ms: null,
    detail: 'In progress…',
  };
  events.unshift(event);
  if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
  const t0 = Date.now();

  const finish = (status: 'ok' | 'error', detail: string) => {
    if (event.status !== 'running') return;
    event.status = status;
    event.ms = Date.now() - t0;
    event.detail = detail.slice(0, 160);
    console.log(
      `${clock(new Date())}  ${kind.padEnd(13)} from ${event.source.padEnd(13)} ` +
        `${status === 'ok' ? 'OK   ' : 'ERROR'}  ${(event.ms / 1000).toFixed(0).padStart(3)}s  ${event.detail}`
    );
  };
  res.on('close', () => finish('error', 'Cancelled: the browser disconnected before it finished'));

  return {
    done: (detail: string) => finish('ok', detail),
    fail: (message: string) => finish('error', message),
  };
}

/* ---------- Live status ---------- */

async function getJson(url: string, timeoutMs = 1500): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function ollamaStatus(model: string | null) {
  const base = getOllamaBaseUrl();
  if (!model || !base) {
    return { configured: false, running: false, model: null, version: null, loaded: null };
  }
  const nativeApi = base.replace(/\/v1$/, '');
  const [version, ps] = await Promise.all([
    getJson(`${nativeApi}/api/version`) as Promise<{ version?: string } | null>,
    getJson(`${nativeApi}/api/ps`) as Promise<{ models?: Array<Record<string, unknown>> } | null>,
  ]);
  const entry = ps?.models?.find((m) => sameOllamaModel(String(m.name ?? ''), model));
  return {
    configured: true,
    running: Boolean(version),
    model,
    version: version?.version ?? null,
    loaded: entry
      ? {
          memoryGb: Number(entry.size ?? 0) / 1e9,
          onGpu: Number(entry.size_vram ?? 0) >= Number(entry.size ?? 1),
          contextLength: entry.context_length ?? null,
          unloadsAt: entry.expires_at ?? null,
        }
      : null,
  };
}

/**
 * A new trycloudflare.com link can take a little while before its address resolves.
 * Asks DNS directly (not this computer's cache), so a cached "not found" doesn't linger here.
 */
const resolvedHosts = new Set<string>();
async function linkResolves(hostname: string): Promise<boolean> {
  if (resolvedHosts.has(hostname)) return true;
  try {
    const resolver = new dns.Resolver({ timeout: 1500, tries: 1 });
    resolver.setServers(['1.1.1.1', '8.8.8.8']);
    const addrs = await resolver.resolve4(hostname);
    if (addrs.length) resolvedHosts.add(hostname);
    return addrs.length > 0;
  } catch {
    return false;
  }
}

/** cloudflared serves its metrics on the first free port in 20241-20245. */
async function tunnelStatus() {
  for (let port = 20241; port <= 20245; port++) {
    const info = (await getJson(`http://127.0.0.1:${port}/quicktunnel`, 500)) as { hostname?: string } | null;
    if (info?.hostname) {
      const ready = (await getJson(`http://127.0.0.1:${port}/ready`, 500)) as { readyConnections?: number } | null;
      return {
        running: true,
        url: `https://${info.hostname}`,
        connections: ready?.readyConnections ?? 0,
        reachable: await linkResolves(info.hostname),
      };
    }
  }
  return { running: false, url: null, connections: 0, reachable: false };
}

export async function getAdminStatus(port: number) {
  const control = getModelControlState();
  const active = control.active;
  const providerName = active ? (getProviderCatalog().find((p) => p.id === active.provider)?.name ?? active.provider) : null;
  const [ollama, tunnel] = await Promise.all([
    ollamaStatus(active?.provider === 'ollama' ? active.model : null),
    tunnelStatus(),
  ]);
  return {
    now: new Date().toISOString(),
    server: { port, uptimeSec: Math.round((Date.now() - startedAt) / 1000) },
    activeModel: active ? { provider: active.provider, providerName, model: active.model } : null,
    defaultModel: control.default,
    modelOverridden: control.overridden,
    modelLoading: control.loadingModel,
    modelLoadError: control.lastLoadError,
    ollamaStarting: isOllamaStarting(),
    tunnelControl: getTunnelControlState(),
    ollama,
    tunnel,
    inProgress: events.filter((e) => e.status === 'running').length,
    events,
  };
}
