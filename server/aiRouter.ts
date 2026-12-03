import { GoogleGenAI } from '@google/genai';

export type ProviderId =
  | 'ollama'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'mistral'
  | 'custom';

export interface ProviderModelOption {
  id: string;
  label: string;
  supportsVision: boolean;
  note: string;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  protocol: string;
  envVar: string;
  configured: boolean;
  defaultVisionModel: string;
  defaultRecipeModel: string;
  models: ProviderModelOption[];
  description: string;
}

const MAX_MODEL_ID_LEN = 120;
const MODEL_ID_RE = /^[a-zA-Z0-9._:/-]+$/;

function hasEnv(name: string): boolean {
  const val = process.env[name]?.trim();
  return Boolean(val && val !== `MY_${name}` && !val.startsWith('MY_'));
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '127.0.0.1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) {
    return true;
  }
  return false;
}

export function validateCustomBaseUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function sanitizeModelId(model: unknown, fallback: string): string {
  if (typeof model !== 'string') return fallback;
  const trimmed = model.trim();
  if (!trimmed || trimmed.length > MAX_MODEL_ID_LEN || !MODEL_ID_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434/v1';

/**
 * Base URL of the local Ollama server's OpenAI-compatible API.
 * Comes only from the server's .env (never from users), so localhost is allowed here.
 */
export function getOllamaBaseUrl(): string | null {
  const raw = process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getOllamaModel(): string | null {
  const raw = process.env.OLLAMA_MODEL?.trim();
  if (!raw) return null;
  const clean = sanitizeModelId(raw, '');
  return clean || null;
}

export function getProviderCatalog(overrides?: { openrouterConnected?: boolean }): ProviderInfo[] {
  const ollamaModel = getOllamaModel();
  const customBase = validateCustomBaseUrl(process.env.CUSTOM_AI_BASE_URL);
  const customConfigured = Boolean(customBase && hasEnv('CUSTOM_AI_API_KEY'));
  const customDefaultModel = sanitizeModelId(process.env.CUSTOM_AI_MODEL, 'gpt-4o-mini');
  const customName = (process.env.CUSTOM_AI_NAME || '').trim() || 'Custom OpenAI-Compatible';

  return [
    // Listed first so it becomes the default whenever it is configured.
    {
      id: 'ollama',
      name: 'On-device (Ollama)',
      protocol: 'Local open-weight model',
      envVar: 'OLLAMA_MODEL',
      configured: Boolean(ollamaModel && getOllamaBaseUrl()),
      defaultVisionModel: ollamaModel ?? '',
      defaultRecipeModel: ollamaModel ?? '',
      description:
        'Runs an open-weight model on this computer with Ollama. Free and private, with no sign-in or API key.',
      models: ollamaModel
        ? [{ id: ollamaModel, label: ollamaModel, supportsVision: true, note: 'Local · free' }]
        : [],
    },
    {
      id: 'gemini',
      name: 'Google Gemini',
      protocol: 'Google GenAI SDK',
      envVar: 'GEMINI_API_KEY',
      configured: hasEnv('GEMINI_API_KEY'),
      defaultVisionModel: 'gemini-4-hydrogen',
      defaultRecipeModel: 'gemini-4-hydrogen',
      description: 'Built-in default provider. Strong multimodal receipt reading and fast structured JSON.',
      models: [
        {
          id: 'gemini-4-hydrogen',
          label: 'Gemini 4 Hydrogen',
          supportsVision: true,
          note: 'Balanced accuracy & speed (recommended)',
        },
        {
          id: 'gemini-3.1-flash-lite',
          label: 'Gemini 3.1 Flash Lite',
          supportsVision: true,
          note: 'Ultra-fast lightweight option',
        },
      ],
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      protocol: 'OAuth PKCE · 300+ Models',
      envVar: 'Connect account or OPENROUTER_API_KEY',
      configured: Boolean(overrides?.openrouterConnected || hasEnv('OPENROUTER_API_KEY')),
      defaultVisionModel: 'openai/gpt-4o-mini',
      defaultRecipeModel: 'openai/gpt-4o-mini',
      description: 'Connect your own OpenRouter account to pick from 300+ models (Claude, GPT, Gemini, Llama, Qwen, Mistral).',
      models: [
        { id: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5 (Anthropic)', supportsVision: true, note: 'Vision + text' },
        { id: 'anthropic/claude-haiku-4.5', label: 'Claude Haiku 4.5 (Anthropic)', supportsVision: true, note: 'Fast recipes' },
        { id: 'openai/gpt-4o', label: 'GPT-4o (OpenAI)', supportsVision: true, note: 'High-accuracy vision' },
        { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini (OpenAI)', supportsVision: true, note: 'Fast & affordable' },
        { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash (Google)', supportsVision: true, note: 'Fast vision + text' },
        { id: 'qwen/qwen2.5-vl-72b-instruct', label: 'Qwen 2.5 VL 72B (Open Weight)', supportsVision: true, note: 'Open-weight vision' },
        { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B (Open Weight)', supportsVision: false, note: 'Fast open-weight text' },
      ],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      protocol: 'OpenAI Chat Completions',
      envVar: 'OPENAI_API_KEY',
      configured: hasEnv('OPENAI_API_KEY'),
      defaultVisionModel: 'gpt-4o',
      defaultRecipeModel: 'gpt-4o-mini',
      description: 'Connect GPT-4o, GPT-4.1, and mini models for receipt vision and meal planning.',
      models: [
        { id: 'gpt-4o', label: 'GPT-4o', supportsVision: true, note: 'High-accuracy vision' },
        { id: 'gpt-4o-mini', label: 'GPT-4o mini', supportsVision: true, note: 'Fast & low-cost' },
        { id: 'gpt-4.1', label: 'GPT-4.1', supportsVision: true, note: 'Strong instruction following' },
        { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', supportsVision: true, note: 'Quick general model' },
      ],
    },
    {
      id: 'anthropic',
      name: 'Anthropic Claude',
      protocol: 'Anthropic Messages API',
      envVar: 'ANTHROPIC_API_KEY',
      configured: hasEnv('ANTHROPIC_API_KEY'),
      defaultVisionModel: 'claude-sonnet-4-5',
      defaultRecipeModel: 'claude-haiku-4-5',
      description: 'Original Grocery AI provider family. Sonnet for receipt accuracy, Haiku for quick recipes.',
      models: [
        { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', supportsVision: true, note: 'High-accuracy vision' },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', supportsVision: true, note: 'Fast recipes & text' },
        { id: 'claude-opus-4-1', label: 'Claude Opus 4.1', supportsVision: true, note: 'Maximum reasoning' },
      ],
    },
    {
      id: 'groq',
      name: 'Groq',
      protocol: 'OpenAI-Compatible',
      envVar: 'GROQ_API_KEY',
      configured: hasEnv('GROQ_API_KEY'),
      defaultVisionModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
      defaultRecipeModel: 'llama-3.3-70b-versatile',
      description: 'Ultra-low-latency open-weight inference for Llama 4 vision and Llama 3.3 recipes.',
      models: [
        { id: 'meta-llama/llama-4-scout-17b-16e-instruct', label: 'Llama 4 Scout 17B Vision', supportsVision: true, note: 'Fast open vision' },
        { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile', supportsVision: false, note: 'Fast text & recipes' },
      ],
    },
    {
      id: 'mistral',
      name: 'Mistral AI',
      protocol: 'OpenAI-Compatible',
      envVar: 'MISTRAL_API_KEY',
      configured: hasEnv('MISTRAL_API_KEY'),
      defaultVisionModel: 'pixtral-large-latest',
      defaultRecipeModel: 'mistral-small-latest',
      description: 'Pixtral multimodal models for receipt OCR and Mistral Small for fast meal ideas.',
      models: [
        { id: 'pixtral-large-latest', label: 'Pixtral Large', supportsVision: true, note: 'Vision specialist' },
        { id: 'mistral-small-latest', label: 'Mistral Small', supportsVision: true, note: 'Fast & efficient' },
      ],
    },
    {
      id: 'custom',
      name: customName,
      protocol: 'OpenAI-Compatible (HTTPS)',
      envVar: 'CUSTOM_AI_BASE_URL + CUSTOM_AI_API_KEY',
      configured: customConfigured,
      defaultVisionModel: customDefaultModel,
      defaultRecipeModel: customDefaultModel,
      description: 'Point to any HTTPS OpenAI-compatible server (LiteLLM, Together, Fireworks, Azure, vLLM).',
      models: [
        { id: customDefaultModel, label: customDefaultModel, supportsVision: true, note: 'Configured default' },
      ],
    },
  ];
}

export interface AICallOptions {
  provider: ProviderId;
  model: string;
  prompt: string;
  systemInstruction?: string;
  image?: { base64: string; mimeType: string };
  jsonMode?: boolean;
  /** API key supplied for this request (a user's own key, or an OpenRouter OAuth session key). */
  apiKeyOverride?: string;
  /** User-supplied base URL for the custom provider. Must already be validated with validateCustomBaseUrl. */
  baseUrlOverride?: string;
  /** True when apiKeyOverride is the user's own pasted key (changes the wording of auth errors). */
  usingUserKey?: boolean;
  /** Sampling temperature; omitted means the provider's default. */
  temperature?: number;
  onChunk?: (text: string) => void;
}

export interface AICallResult {
  text: string;
  providerUsed: ProviderId;
  modelUsed: string;
}

const OPENAI_COMPAT_ENDPOINTS: Partial<Record<ProviderId, { baseUrl: string; envVar: string }>> = {
  openai: { baseUrl: 'https://api.openai.com/v1', envVar: 'OPENAI_API_KEY' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', envVar: 'OPENROUTER_API_KEY' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', envVar: 'GROQ_API_KEY' },
  mistral: { baseUrl: 'https://api.mistral.ai/v1', envVar: 'MISTRAL_API_KEY' },
};

function createFriendlyProviderError(
  provider: ProviderId,
  status: number,
  rawMessage: string,
  usingUserKey = false
): Error {
  const clean = rawMessage.slice(0, 260);
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|invalid_api_key/i.test(clean)) {
    if (usingUserKey) {
      const info = getProviderCatalog().find((p) => p.id === provider);
      return new Error(
        `${info?.name ?? provider} rejected the API key you entered. Check it in Settings > Your API keys.`
      );
    }
    if (provider === 'gemini') {
      return new Error('Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.');
    }
    const info = getProviderCatalog().find((p) => p.id === provider);
    return new Error(`${info?.name ?? provider} credentials were rejected. Check ${info?.envVar ?? 'the server secret'} in Settings > Secrets.`);
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate_limit/i.test(clean)) {
    return new Error('Rate limit reached for this AI model. Wait a moment, switch to another model, or check your provider quota.');
  }
  if (status === 404 || /NOT_FOUND|model_not_found/i.test(clean)) {
    return new Error(`Model not found on ${provider}. Verify the model ID in Settings > AI Models.`);
  }
  return new Error(clean || `Upstream ${provider} request failed (HTTP ${status}).`);
}

async function callGemini(opts: AICallOptions): Promise<AICallResult> {
  const apiKey = opts.apiKeyOverride?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith('MY_')) {
    throw new Error('Google Gemini needs an API key. Paste yours in Settings > Your API keys.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (opts.image) {
    parts.push({
      inlineData: {
        mimeType: opts.image.mimeType,
        data: opts.image.base64,
      },
    });
  }
  parts.push({ text: opts.prompt });

  const config: Record<string, unknown> = {};
  if (opts.systemInstruction) {
    config.systemInstruction = opts.systemInstruction;
  }
  if (opts.jsonMode) {
    config.responseMimeType = 'application/json';
  }

  try {
    if (opts.onChunk) {
      const stream = await ai.models.generateContentStream({
        model: opts.model,
        contents: { parts },
        config,
      });
      let full = '';
      for await (const chunk of stream) {
        const piece = chunk.text ?? '';
        if (piece) {
          full += piece;
          opts.onChunk(piece);
        }
      }
      return { text: full, providerUsed: 'gemini', modelUsed: opts.model };
    }

    const response = await ai.models.generateContent({
      model: opts.model,
      contents: { parts },
      config,
    });
    return {
      text: response.text ?? '',
      providerUsed: 'gemini',
      modelUsed: opts.model,
    };
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    throw createFriendlyProviderError('gemini', e?.status ?? 500, e?.message ?? String(err), opts.usingUserKey);
  }
}

async function callAnthropic(opts: AICallOptions): Promise<AICallResult> {
  const apiKey = opts.apiKeyOverride?.trim() || process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Anthropic Claude needs an API key. Paste yours in Settings > Your API keys.');
  }

  const content: Array<Record<string, unknown>> = [];
  if (opts.image) {
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: opts.image.mimeType,
        data: opts.image.base64,
      },
    });
  }
  content.push({ type: 'text', text: opts.prompt });

  const body: Record<string, unknown> = {
    model: opts.model,
    max_tokens: 4096,
    messages: [{ role: 'user', content }],
    stream: Boolean(opts.onChunk),
  };
  if (opts.systemInstruction) {
    body.system = opts.systemInstruction;
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw createFriendlyProviderError('anthropic', res.status, errBody, opts.usingUserKey);
  }

  if (opts.onChunk && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const payload = line.slice(6).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta' && parsed.delta?.text) {
            full += parsed.delta.text;
            opts.onChunk(parsed.delta.text);
          }
        } catch {
          // ignore malformed SSE keep-alive lines
        }
      }
    }
    return { text: full, providerUsed: 'anthropic', modelUsed: opts.model };
  }

  const json = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
  const text = (json.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
  return { text, providerUsed: 'anthropic', modelUsed: opts.model };
}

async function callOpenAICompatible(opts: AICallOptions): Promise<AICallResult> {
  let baseUrl: string;
  let apiKey: string | undefined;

  if (opts.provider === 'ollama') {
    const local = getOllamaBaseUrl();
    if (!local || !getOllamaModel()) {
      throw new Error('The on-device model is not set up. Set OLLAMA_MODEL in .env and restart the server.');
    }
    baseUrl = local;
    apiKey = 'ollama'; // Ollama ignores the key, but the OpenAI-compatible API expects one.
  } else if (opts.provider === 'custom' && opts.baseUrlOverride) {
    // User-supplied endpoint: only ever send the user's own key there, never the server's secret.
    const valid = validateCustomBaseUrl(opts.baseUrlOverride);
    if (!valid) {
      throw new Error('The custom base URL must be a public HTTPS address (e.g. https://api.together.xyz/v1).');
    }
    baseUrl = valid;
    apiKey = opts.apiKeyOverride?.trim();
  } else if (opts.provider === 'custom') {
    const valid = validateCustomBaseUrl(process.env.CUSTOM_AI_BASE_URL);
    if (!valid) {
      throw new Error('CUSTOM_AI_BASE_URL must be a valid public HTTPS endpoint configured on the server.');
    }
    baseUrl = valid;
    apiKey = opts.apiKeyOverride?.trim() || process.env.CUSTOM_AI_API_KEY?.trim();
  } else {
    const cfg = OPENAI_COMPAT_ENDPOINTS[opts.provider];
    if (!cfg) throw new Error(`Unsupported provider: ${opts.provider}`);
    baseUrl = cfg.baseUrl;
    apiKey = opts.apiKeyOverride?.trim() || process.env[cfg.envVar]?.trim();
  }

  if (!apiKey) {
    if (opts.provider === 'openrouter') {
      throw new Error('OpenRouter needs an API key. Paste yours in Settings > Your API keys, or sign in with OpenRouter.');
    }
    const info = getProviderCatalog().find((p) => p.id === opts.provider);
    throw new Error(`${info?.name ?? opts.provider} needs an API key. Paste yours in Settings > Your API keys.`);
  }

  const userContent: Array<Record<string, unknown>> | string = opts.image
    ? [
        {
          type: 'image_url',
          image_url: { url: `data:${opts.image.mimeType};base64,${opts.image.base64}` },
        },
        { type: 'text', text: opts.prompt },
      ]
    : opts.prompt;

  const messages: Array<Record<string, unknown>> = [];
  if (opts.systemInstruction) {
    messages.push({ role: 'system', content: opts.systemInstruction });
  }
  messages.push({ role: 'user', content: userContent });

  // Local models can take minutes; streaming makes headers arrive immediately so Node's
  // 5-minute response-header timeout never fires. Chunks are still assembled into full text.
  const shouldStream = Boolean(opts.onChunk) || opts.provider === 'ollama';
  const body: Record<string, unknown> = {
    model: opts.model,
    messages,
    stream: shouldStream,
  };
  if (typeof opts.temperature === 'number') {
    body.temperature = opts.temperature;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (opts.provider === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'https://grocery-ai.local';
    headers['X-Title'] = 'Grocery AI';
  }

  const endpoint = `${baseUrl}/chat/completions`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch (err: unknown) {
    if (opts.provider === 'ollama') {
      throw new Error('Could not reach Ollama on this computer. Open the Ollama app and try again.');
    }
    throw err;
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw createFriendlyProviderError(opts.provider, res.status, errBody, opts.usingUserKey);
  }

  if (shouldStream && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            full += delta;
            opts.onChunk?.(delta);
          }
        } catch {
          // ignore non-JSON SSE lines
        }
      }
    }
    return { text: full, providerUsed: opts.provider, modelUsed: opts.model };
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((c) => c.text ?? '').join('')
        : '';

  return { text, providerUsed: opts.provider, modelUsed: opts.model };
}

export async function invokeAI(opts: AICallOptions): Promise<AICallResult> {
  const catalog = getProviderCatalog();
  const providerInfo = catalog.find((p) => p.id === opts.provider);
  if (!providerInfo) {
    throw new Error(`Unknown AI provider: ${String(opts.provider)}`);
  }

  const cleanModel = sanitizeModelId(
    opts.model,
    opts.image ? providerInfo.defaultVisionModel : providerInfo.defaultRecipeModel
  );
  const finalOpts: AICallOptions = { ...opts, model: cleanModel };

  if (opts.provider === 'gemini') {
    return callGemini(finalOpts);
  }
  if (opts.provider === 'anthropic') {
    return callAnthropic(finalOpts);
  }
  return callOpenAICompatible(finalOpts);
}

export function extractJsonFromText(raw: string): unknown {
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    // continue
  }

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }

  const firstObj = text.indexOf('{');
  const firstArr = text.indexOf('[');
  const pairs: Array<[string, string]> =
    firstArr >= 0 && (firstObj < 0 || firstArr < firstObj)
      ? [
          ['[', ']'],
          ['{', '}'],
        ]
      : [
          ['{', '}'],
          ['[', ']'],
        ];

  for (const [open, close] of pairs) {
    const a = text.indexOf(open);
    const b = text.lastIndexOf(close);
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(text.slice(a, b + 1));
      } catch {
        // continue
      }
    }
  }

  throw new Error('The AI model returned a response that could not be parsed as valid JSON. Try again or switch models.');
}
