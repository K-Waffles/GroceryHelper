/**
 * Which model the app uses, and switching it from the local dashboard.
 *
 * By default the app uses the first configured provider (the on-device model from
 * OLLAMA_MODEL in .env). The dashboard can override that for testing; the override lives
 * only in memory, so restarting the server goes back to the .env default.
 */
import fs from 'node:fs';
import {
  getOllamaBaseUrl,
  getProviderCatalog,
  invokeAI,
  sanitizeModelId,
  type ProviderId,
} from './aiRouter.ts';

export interface ModelChoice {
  provider: ProviderId;
  model: string;
}

export interface LocalModelInfo {
  name: string;
  parameterSize: string | null;
  quantization: string | null;
  sizeGb: number;
}

let override: ModelChoice | null = null;
let loadingModel: string | null = null;
let lastLoadError: string | null = null;
let sampleImagePath: string | null = null;

/** A receipt photo used to warm up a newly loaded model. */
export function setWarmUpImage(path: string): void {
  sampleImagePath = path;
}

/** Ollama treats "name" and "name:latest" as the same model. */
export function sameOllamaModel(a: string, b: string): boolean {
  const norm = (m: string) => (m.includes(':') ? m : `${m}:latest`);
  return norm(a) === norm(b);
}

export function getDefaultChoice(): ModelChoice | null {
  const p = getProviderCatalog().find((x) => x.configured);
  return p ? { provider: p.id, model: p.defaultVisionModel } : null;
}

/** The model every AI request uses right now. */
export function getActiveChoice(): ModelChoice | null {
  return override ?? getDefaultChoice();
}

export function getModelControlState() {
  return {
    active: getActiveChoice(),
    default: getDefaultChoice(),
    overridden: override !== null,
    loadingModel,
    lastLoadError,
  };
}

function nativeOllamaApi(): string | null {
  const base = getOllamaBaseUrl();
  return base ? base.replace(/\/v1$/, '') : null;
}

async function postJson(url: string, body: unknown, timeoutMs: number): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Models installed in Ollama that can read images (both scanning and recipes use them). */
export async function listLocalVisionModels(): Promise<LocalModelInfo[]> {
  const api = nativeOllamaApi();
  if (!api) return [];
  try {
    const tags = (await (await fetch(`${api}/api/tags`, { signal: AbortSignal.timeout(2000) })).json()) as {
      models?: Array<{ name: string; size?: number; details?: { parameter_size?: string; quantization_level?: string } }>;
    };
    const all = tags.models ?? [];
    const withCaps = await Promise.all(
      all.map(async (m) => {
        try {
          const show = (await (await postJson(`${api}/api/show`, { model: m.name }, 3000)).json()) as {
            capabilities?: string[];
          };
          return { m, vision: Boolean(show.capabilities?.includes('vision')) };
        } catch {
          return { m, vision: false };
        }
      })
    );
    return withCaps
      .filter((x) => x.vision)
      .map(({ m }) => ({
        name: m.name,
        parameterSize: m.details?.parameter_size ?? null,
        quantization: m.details?.quantization_level ?? null,
        sizeGb: Number(m.size ?? 0) / 1e9,
      }))
      .sort((a, b) => a.sizeGb - b.sizeGb);
  } catch {
    return [];
  }
}

/** Cloud models from providers whose API key is set in the server's .env. */
export function listCloudModels() {
  return getProviderCatalog()
    .filter((p) => p.configured && p.id !== 'ollama')
    .map((p) => ({
      provider: p.id,
      providerName: p.name,
      models: p.models.filter((m) => m.supportsVision).map((m) => ({ id: m.id, label: m.label })),
    }));
}

/**
 * Load an Ollama model, keep it in memory for an hour, and run one short scan of a sample
 * receipt. The first image request after loading is several times slower, so we pay that
 * here instead of during someone's first scan.
 */
export async function warmUpOllamaModel(model: string): Promise<void> {
  const api = nativeOllamaApi();
  if (!api) return;
  loadingModel = model;
  lastLoadError = null;
  const t0 = Date.now();
  try {
    const load = await postJson(`${api}/api/generate`, { model, keep_alive: '1h' }, 180_000);
    if (!load.ok) throw new Error(`Ollama could not load "${model}" (HTTP ${load.status}).`);
    console.log(`On-device model "${model}" loaded via Ollama; warming up with a sample receipt...`);
    if (sampleImagePath) {
      await invokeAI({
        provider: 'ollama',
        model,
        prompt: 'What is the store name on this receipt? Reply with the name only.',
        image: { base64: fs.readFileSync(sampleImagePath).toString('base64'), mimeType: 'image/jpeg' },
        temperature: 0,
      });
    }
    console.log(`On-device model "${model}" ready (${Math.round((Date.now() - t0) / 1000)}s warm-up)`);
  } catch (err: unknown) {
    lastLoadError =
      err instanceof Error && !/fetch failed/i.test(err.message)
        ? err.message
        : 'Ollama is not running. Open the Ollama app.';
    console.log(`Warm-up of "${model}" failed: ${lastLoadError}`);
  } finally {
    if (loadingModel === model) loadingModel = null;
  }
}

/** Free the model's memory (on a 16 GB laptop two models at once is too much). */
async function unloadOllamaModel(model: string): Promise<void> {
  const api = nativeOllamaApi();
  if (!api) return;
  try {
    await postJson(`${api}/api/generate`, { model, keep_alive: 0 }, 10_000);
  } catch {
    // Not fatal: Ollama unloads idle models on its own.
  }
}

/**
 * Switch the model every request uses, or pass null to go back to the .env default.
 * Returns an error message if the choice isn't available.
 */
export async function switchModel(choice: ModelChoice | null): Promise<string | null> {
  const previous = getActiveChoice();

  if (choice) {
    const model = sanitizeModelId(choice.model, '');
    if (!model) return 'That model name is not valid.';
    if (choice.provider === 'ollama') {
      const local = await listLocalVisionModels();
      if (!local.some((m) => sameOllamaModel(m.name, model))) {
        return `"${model}" is not installed in Ollama, or it can't read images.`;
      }
    } else {
      const cloud = listCloudModels().find((p) => p.provider === choice.provider);
      if (!cloud) return 'That provider is not set up on the server.';
      if (!cloud.models.some((m) => m.id === model)) return 'That model is not offered by this provider.';
    }
    const def = getDefaultChoice();
    const isDefault =
      def && def.provider === choice.provider && (def.provider === 'ollama' ? sameOllamaModel(def.model, model) : def.model === model);
    override = isDefault ? null : { provider: choice.provider, model };
  } else {
    override = null;
  }

  const next = getActiveChoice();
  const changed =
    !previous || !next || previous.provider !== next.provider ||
    !(next.provider === 'ollama' ? sameOllamaModel(previous.model, next.model) : previous.model === next.model);
  if (changed) {
    console.log(`Model switched from the dashboard: ${previous?.model ?? 'none'} -> ${next?.model ?? 'none'}`);
    if (previous?.provider === 'ollama') void unloadOllamaModel(previous.model);
    if (next?.provider === 'ollama') void warmUpOllamaModel(next.model);
  }
  return null;
}
