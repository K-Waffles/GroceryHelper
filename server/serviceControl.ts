/**
 * Start and stop the pieces the app depends on, from the local dashboard:
 * - the Cloudflare quick tunnel (cloudflared, run as a child process of this server), and
 * - the Ollama app (macOS: `open -a Ollama`).
 *
 * The tunnel stops automatically when this server exits.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getOllamaBaseUrl } from './aiRouter.ts';
import { getActiveChoice, warmUpOllamaModel } from './modelControl.ts';

/* ---------- Tunnel ---------- */

type TunnelState = 'stopped' | 'starting' | 'running' | 'error';

let tunnelProcess: ChildProcess | null = null;
let tunnelState: TunnelState = 'stopped';
let tunnelUrl: string | null = null;
let tunnelError: string | null = null;
let tunnelOutput: string[] = [];

/** Turn cloudflared's last messages into something a person can act on. */
function explainTunnelFailure(code: number | null): string {
  const text = tunnelOutput.join('\n');
  if (/status 429|Too Many Requests/i.test(text)) {
    return 'Cloudflare is limiting how often new tunnel links can be made. Wait a few minutes, then click Start tunnel again.';
  }
  if (/no such host|dial tcp|network is unreachable|i\/o timeout/i.test(text)) {
    return 'Couldn’t reach Cloudflare. Check this computer’s internet connection, then try again.';
  }
  const lastError = [...tunnelOutput].reverse().find((l) => /\bERR\b|failed/i.test(l));
  return lastError
    ? `The tunnel stopped: ${lastError.replace(/^\S+Z\s+/, '').slice(0, 200)}`
    : `The tunnel stopped unexpectedly (exit code ${code ?? 'unknown'}).`;
}

function findCloudflared(): string | null {
  const candidates = [
    process.env.CLOUDFLARED_PATH,
    path.join(os.homedir(), '.local/bin/cloudflared'),
    '/opt/homebrew/bin/cloudflared',
    '/usr/local/bin/cloudflared',
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export function getTunnelControlState() {
  return {
    managed: tunnelProcess !== null,
    state: tunnelState,
    url: tunnelUrl,
    error: tunnelError,
    installed: findCloudflared() !== null,
  };
}

/** Start a quick tunnel to this server. Returns an error message, or null on success. */
export function startTunnel(port: number): string | null {
  if (tunnelProcess) return null;
  const bin = findCloudflared();
  if (!bin) {
    tunnelState = 'error';
    tunnelError = 'cloudflared is not installed (expected at ~/.local/bin/cloudflared).';
    return tunnelError;
  }

  tunnelState = 'starting';
  tunnelUrl = null;
  tunnelError = null;
  tunnelOutput = [];
  // http2 holds up better than the default QUIC on networks that drop idle UDP connections.
  const child = spawn(
    bin,
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://localhost:${port}`],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  tunnelProcess = child;

  const onOutput = (chunk: Buffer) => {
    const text = chunk.toString();
    tunnelOutput.push(...text.split('\n').filter(Boolean));
    if (tunnelOutput.length > 40) tunnelOutput = tunnelOutput.slice(-40);
    const url = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (url && !tunnelUrl) {
      tunnelUrl = url;
      console.log(`Tunnel link: ${url}`);
    }
    if (/Registered tunnel connection/.test(text)) tunnelState = 'running';
  };
  child.stdout?.on('data', onOutput);
  child.stderr?.on('data', onOutput);

  child.on('error', (err) => {
    tunnelState = 'error';
    tunnelError = `Could not start cloudflared: ${err.message}`;
  });
  child.on('exit', (code) => {
    if (tunnelProcess === child) tunnelProcess = null;
    if (tunnelState !== 'stopped') {
      tunnelState = 'error';
      tunnelError = explainTunnelFailure(code);
      console.log(tunnelError);
    }
    tunnelUrl = null;
  });
  console.log('Starting tunnel…');
  return null;
}

export function stopTunnel(): void {
  tunnelState = 'stopped';
  tunnelError = null;
  tunnelUrl = null;
  if (tunnelProcess) {
    tunnelProcess.kill('SIGTERM');
    tunnelProcess = null;
    console.log('Tunnel stopped.');
  }
}

// Never leave a tunnel running after the server exits.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    stopTunnel();
    process.exit(0);
  });
}
process.once('exit', () => tunnelProcess?.kill('SIGTERM'));

/* ---------- Ollama ---------- */

let ollamaStarting = false;

export function isOllamaStarting(): boolean {
  return ollamaStarting;
}

async function ollamaIsUp(): Promise<boolean> {
  const base = getOllamaBaseUrl();
  if (!base) return false;
  try {
    const res = await fetch(`${base.replace(/\/v1$/, '')}/api/version`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Open the Ollama app if it isn't running, wait for it, then load and warm up the active
 * model. Returns an error message, or null when Ollama is starting or already running.
 */
export async function startOllama(): Promise<string | null> {
  if (await ollamaIsUp()) {
    const active = getActiveChoice();
    if (active?.provider === 'ollama') void warmUpOllamaModel(active.model);
    return null;
  }
  if (process.platform !== 'darwin') return 'Start Ollama manually on this system.';
  if (ollamaStarting) return null;

  ollamaStarting = true;
  spawn('open', ['-a', 'Ollama'], { stdio: 'ignore' }).on('error', () => {
    ollamaStarting = false;
  });
  console.log('Opening Ollama…');

  void (async () => {
    for (let i = 0; i < 60 && !(await ollamaIsUp()); i++) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    ollamaStarting = false;
    const active = getActiveChoice();
    if ((await ollamaIsUp()) && active?.provider === 'ollama') await warmUpOllamaModel(active.model);
  })();
  return null;
}
