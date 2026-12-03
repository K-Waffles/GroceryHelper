import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type Request } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  extractJsonFromText,
  getProviderCatalog,
  invokeAI,
  validateCustomBaseUrl,
  type ProviderId,
  type ProviderModelOption,
} from './server/aiRouter.ts';
import { readReceiptLocal } from './server/localReceipt.ts';
import { getAdminStatus, isLocalAdminRequest, trackRequest } from './server/adminStatus.ts';
import {
  getActiveChoice,
  listCloudModels,
  listLocalVisionModels,
  setWarmUpImage,
  switchModel,
  warmUpOllamaModel,
} from './server/modelControl.ts';
import { startOllama, startTunnel, stopTunnel } from './server/serviceControl.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type FoodKeeperRow = [
  string,
  string,
  [number, number] | null,
  [number, number] | null,
  [number, number] | null,
];

const FK_PATH = path.resolve(__dirname, 'src/data/foodkeeper_compact.json');
const FK: FoodKeeperRow[] = JSON.parse(fs.readFileSync(FK_PATH, 'utf8'));
const FK_PROMPT_LIST = FK.map((r, i) => `${i}|${r[0]}|${r[1]}`).join('\n');

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_PROVIDERS = new Set<ProviderId>([
  'ollama',
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'groq',
  'mistral',
  'custom',
]);

/* ---------- OpenRouter OAuth PKCE server-side store ---------- */

interface PendingPKCEFlow {
  codeVerifier: string;
  createdAt: number;
}

interface OpenRouterAccountMeta {
  connected: boolean;
  label: string;
  limitRemaining: number | null;
  isFreeTier: boolean;
}

interface OpenRouterSession {
  apiKey: string;
  account: OpenRouterAccountMeta;
  createdAt: number;
}

const FLOW_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const pendingFlows = new Map<string, PendingPKCEFlow>();
const openRouterSessions = new Map<string, OpenRouterSession>();

let cachedOpenRouterModels: { fetchedAt: number; models: ProviderModelOption[] } | null = null;
const MODELS_CACHE_TTL_MS = 15 * 60 * 1000;

function pruneStores() {
  const now = Date.now();
  for (const [k, v] of pendingFlows.entries()) {
    if (now - v.createdAt > FLOW_TTL_MS) pendingFlows.delete(k);
  }
  for (const [k, v] of openRouterSessions.entries()) {
    if (now - v.createdAt > SESSION_TTL_MS) openRouterSessions.delete(k);
  }
}

function getAppBaseUrl(port: number): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  return `http://localhost:${port}`;
}

function getOpenRouterSession(req: Request): OpenRouterSession | null {
  pruneStores();
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 128) return null;
  return openRouterSessions.get(token) ?? null;
}

/* ---------- Bring-your-own API key (per request) ---------- */

const MAX_USER_KEY_LEN = 512;
// Printable ASCII with no spaces: rejects pasted whitespace/newlines and anything header-unsafe.
const USER_KEY_RE = /^[\x21-\x7E]+$/;

interface RequestCredentials {
  apiKeyOverride?: string;
  baseUrlOverride?: string;
  usingUserKey: boolean;
}

/**
 * Work out which credentials to use for one AI call.
 * Priority: the user's own pasted key (X-AI-Key header) > OpenRouter OAuth session > server .env secrets.
 * Keys are used only for the outbound provider call and are never stored or logged.
 */
function resolveCredentials(
  req: Request,
  provider: ProviderId,
  orSession: OpenRouterSession | null
): RequestCredentials {
  const rawKey = req.get('x-ai-key')?.trim() ?? '';
  const userKey =
    rawKey && rawKey.length <= MAX_USER_KEY_LEN && USER_KEY_RE.test(rawKey) ? rawKey : undefined;

  if (provider === 'custom') {
    const rawBase = req.get('x-ai-base-url')?.trim();
    if (rawBase) {
      if (!userKey) {
        throw new Error('Add an API key for your custom endpoint in Settings > Your API keys.');
      }
      const baseUrl = validateCustomBaseUrl(rawBase);
      if (!baseUrl) {
        throw new Error('The custom base URL must be a public HTTPS address (e.g. https://api.together.xyz/v1).');
      }
      return { apiKeyOverride: userKey, baseUrlOverride: baseUrl, usingUserKey: true };
    }
  }

  if (userKey) return { apiKeyOverride: userKey, usingUserKey: true };
  if (provider === 'openrouter' && orSession) {
    return { apiKeyOverride: orSession.apiKey, usingUserKey: false };
  }
  return { usingUserKey: false };
}

function safeJsonForInlineScript(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function renderOAuthCallbackHtml(payload: Record<string, unknown>, heading: string, detail: string): string {
  const safePayload = safeJsonForInlineScript(payload);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Grocery AI — OpenRouter</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #F8FAF9; color: #111815; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .box { max-width: 400px; background: #fff; border: 1px solid #E4E8E6; border-radius: 12px; padding: 24px; text-align: center; }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; color: #52605A; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1>${heading}</h1>
      <p>${detail}</p>
    </div>
    <script>
      (function () {
        var msg = ${safePayload};
        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(msg, window.location.origin);
          } catch (e) {
            window.opener.postMessage(msg, '*');
          }
          setTimeout(function () { window.close(); }, 350);
        }
      })();
    </script>
  </body>
</html>`;
}

/* ---------- Prompt builders ---------- */

function buildReceiptPrompt(): string {
  return `You are the receipt reader inside Grocery AI, an app that helps households waste less food.
The image is a photo of a grocery receipt. Read it and return ONLY one JSON object, no other text.

Rules:
- List every product line printed on the receipt exactly once, in order, including non-food products, fees, discounts, coupons and voided lines. Do not list subtotal, tax, total, payment, change or loyalty-summary lines.
- For a product sold by weight or count (a second line like "1.62 lb @ 4.79/lb" or "4 @ 0.23"), report ONE item whose price is the extended line price.
- "line" = the product text as printed (e.g. "ORG BRCLI CRWN"). "name" = a plain-English grocery name (e.g. "Organic broccoli crowns").
- is_food = true only for food or drink the household will store and eat. Set is_food = false and give exclude_reason for: "non-food" (paper towels, soap...), "fee" (bag fee, bottle deposit), "discount" (club savings), "coupon", "voided" (an item that is voided later on the receipt AND the void line itself).
- For food items, choose foodkeeper_id: the id of the closest food in the USDA FoodKeeper list below ("id|name|category"). Prefer fresh items over canned/frozen unless the receipt says otherwise. If nothing fits, use null.
- storage = where this item is normally kept at home after purchase: "fridge", "pantry" or "freezer".
- match_confidence = "high", "medium" or "low" for the FoodKeeper match.
- purchase_date: the receipt date as YYYY-MM-DD (assume 20xx for 2-digit years), or null if unreadable.
- PRIVACY: never copy card numbers, loyalty/member numbers, people's names, or authorization codes into any field.

JSON shape:
{"store":"STORE NAME","purchase_date":"2026-11-28","items":[{"line":"BROCCOLI CROWNS","name":"Broccoli crowns","price":2.49,"is_food":true,"exclude_reason":null,"foodkeeper_id":244,"storage":"fridge","match_confidence":"high"}]}

USDA FoodKeeper list:
${FK_PROMPT_LIST}`;
}

interface RecipePromptItem {
  id: number;
  name: string;
  daysText: string;
}

function buildRecipePrompt(
  soon: RecipePromptItem[],
  rest: RecipePromptItem[],
  diets: string[],
  dislikes: string,
  fresh: boolean
): string {
  const fmt = (i: RecipePromptItem) => `${i.id}|${i.name}|${i.daysText}`;
  const varietyHint = fresh
    ? '\nGive a fresh, different set of 3 creative home recipes than typical defaults.'
    : '';
  return `You plan meals for Grocery AI, an app that helps people use food before it spoils.
Suggest exactly 3 simple home recipes (under 45 minutes). Each recipe MUST use at least 2 of the "expiring soon" items, and should prioritize the ones with the fewest days left.
Only use items from the two lists below plus common pantry staples (oil, salt, pepper, spices, flour, rice, pasta, garlic, onion, vinegar, soy sauce). Never invent fridge items.
Diet profile: ${diets.length ? diets.join(', ') : 'no restrictions'}. Dislikes / never use: ${dislikes || 'none'}. Respect these strictly.${varietyHint}

Expiring soon (id|name|days left):
${soon.map(fmt).join('\n')}

Also in the fridge (id|name|days left):
${rest.length ? rest.map(fmt).join('\n') : '(nothing else)'}

Reply with ONLY a JSON array of 3 objects:
[{"title":"Broccoli cheddar frittata","minutes":25,"uses":[3,5],"pantry_staples":["olive oil","salt"],"steps":["Whisk eggs...","..."],"why":"Uses the broccoli before it turns"}]
"uses" lists the integer ids of fridge items used. Keep 4-6 short steps per recipe.`;
}


async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '25mb' }));

  /* ---------- Local status dashboard (this computer only) ---------- */

  // Not reachable through the tunnel or from other devices: those get a plain 404.
  app.get('/admin', (req, res) => {
    if (!isLocalAdminRequest(req)) {
      res.status(404).send('Not found');
      return;
    }
    res.sendFile(path.resolve(__dirname, 'server/admin.html'));
  });

  app.get('/api/admin/status', async (req, res) => {
    if (!isLocalAdminRequest(req)) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getAdminStatus(PORT));
  });

  /**
   * Changes must come from the dashboard page itself. A website open in another tab could
   * otherwise send requests to localhost from your browser; browsers always attach an Origin
   * header to such POSTs, so we require it to be this server's own localhost address.
   */
  const isDashboardWrite = (req: Request): boolean => {
    if (!isLocalAdminRequest(req)) return false;
    const origin = req.get('origin');
    return origin === `http://localhost:${PORT}` || origin === `http://127.0.0.1:${PORT}`;
  };

  app.get('/api/admin/models', async (req, res) => {
    if (!isLocalAdminRequest(req)) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ local: await listLocalVisionModels(), cloud: listCloudModels() });
  });

  // Body: {"action": "start"} or {"action": "stop"}.
  app.post('/api/admin/tunnel', (req, res) => {
    if (!isDashboardWrite(req)) {
      res.status(403).json({ error: 'Only the dashboard on this computer can control the tunnel.' });
      return;
    }
    if (req.body?.action === 'stop') {
      stopTunnel();
      res.json({ ok: true });
      return;
    }
    const error = startTunnel(PORT);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/ollama', async (req, res) => {
    if (!isDashboardWrite(req)) {
      res.status(403).json({ error: 'Only the dashboard on this computer can start Ollama.' });
      return;
    }
    const error = await startOllama();
    if (error) {
      res.status(400).json({ error });
      return;
    }
    res.json({ ok: true });
  });

  // Body: {"provider": "ollama", "model": "qwen3-vl:8b-instruct"}, or {"reset": true} for the .env default.
  app.post('/api/admin/model', async (req, res) => {
    if (!isDashboardWrite(req)) {
      res.status(403).json({ error: 'Only the dashboard on this computer can change the model.' });
      return;
    }
    const body = (req.body ?? {}) as { provider?: unknown; model?: unknown; reset?: unknown };
    const error = body.reset
      ? await switchModel(null)
      : VALID_PROVIDERS.has(body.provider as ProviderId) && typeof body.model === 'string'
        ? await switchModel({ provider: body.provider as ProviderId, model: body.model })
        : 'Choose a model to switch to.';
    if (error) {
      res.status(400).json({ error });
      return;
    }
    res.json({ ok: true, active: getActiveChoice() });
  });

  /* ---------- OpenRouter OAuth PKCE Routes ---------- */

  app.post('/api/auth/openrouter/start', (_req, res) => {
    pruneStores();
    const flowId = crypto.randomBytes(16).toString('hex');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    pendingFlows.set(flowId, { codeVerifier, createdAt: Date.now() });

    const baseUrl = getAppBaseUrl(PORT);
    const callbackUrl = `${baseUrl}/auth/openrouter/callback/${flowId}`;
    const authParams = new URLSearchParams({
      callback_url: callbackUrl,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    res.json({
      authUrl: `https://openrouter.ai/auth?${authParams.toString()}`,
      callbackUrl,
    });
  });

  const handleOpenRouterCallback = async (req: Request, res: express.Response) => {
    pruneStores();
    const flowId = typeof req.params.flowId === 'string' ? req.params.flowId : '';
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';

    if (!/^[a-f0-9]{32}$/.test(flowId)) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            { type: 'OPENROUTER_AUTH_ERROR', error: 'Invalid authentication session.' },
            'Connection failed',
            'Invalid or expired OpenRouter login session. Please close this window and try again.'
          )
        );
      return;
    }

    const pending = pendingFlows.get(flowId);
    pendingFlows.delete(flowId);

    if (!pending) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            { type: 'OPENROUTER_AUTH_ERROR', error: 'Login session expired. Please try again.' },
            'Session expired',
            'Your OpenRouter sign-in took too long or was already used. Please close this window and click Connect again.'
          )
        );
      return;
    }

    if (!code) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            { type: 'OPENROUTER_AUTH_ERROR', error: 'OpenRouter authorization was cancelled.' },
            'Connection cancelled',
            'No authorization code was returned from OpenRouter. You can close this window.'
          )
        );
      return;
    }

    try {
      const exchangeRes = await fetch('https://openrouter.ai/api/v1/auth/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          code_verifier: pending.codeVerifier,
          code_challenge_method: 'S256',
        }),
      });

      if (!exchangeRes.ok) {
        const errText = await exchangeRes.text().catch(() => '');
        throw new Error(errText.slice(0, 200) || `OpenRouter rejected code exchange (HTTP ${exchangeRes.status}).`);
      }

      const exchangeJson = (await exchangeRes.json()) as { key?: string };
      const apiKey = typeof exchangeJson.key === 'string' ? exchangeJson.key.trim() : '';
      if (!apiKey) {
        throw new Error('OpenRouter did not return a valid session key.');
      }

      // Fetch non-sensitive metadata about the user's OpenRouter key (label / credits)
      let account: OpenRouterAccountMeta = {
        connected: true,
        label: 'OpenRouter account',
        limitRemaining: null,
        isFreeTier: false,
      };
      try {
        const keyInfoRes = await fetch('https://openrouter.ai/api/v1/auth/key', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        if (keyInfoRes.ok) {
          const infoJson = (await keyInfoRes.json()) as {
            data?: {
              label?: string;
              limit_remaining?: number | null;
              is_free_tier?: boolean;
            };
          };
          if (infoJson?.data) {
            account = {
              connected: true,
              label: infoJson.data.label || 'OpenRouter account',
              limitRemaining:
                typeof infoJson.data.limit_remaining === 'number'
                  ? infoJson.data.limit_remaining
                  : null,
              isFreeTier: Boolean(infoJson.data.is_free_tier),
            };
          }
        }
      } catch {
        // Metadata lookup is optional; proceed with connected account
      }

      const sessionToken = crypto.randomBytes(32).toString('base64url');
      openRouterSessions.set(sessionToken, {
        apiKey,
        account,
        createdAt: Date.now(),
      });

      res.send(
        renderOAuthCallbackHtml(
          { type: 'OPENROUTER_AUTH_SUCCESS', sessionToken, account },
          'OpenRouter connected',
          'Your OpenRouter account is connected to Grocery AI. This window will close automatically.'
        )
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to finish OpenRouter sign-in.';
      res
        .status(502)
        .send(
          renderOAuthCallbackHtml(
            { type: 'OPENROUTER_AUTH_ERROR', error: msg },
            'Connection error',
            'Could not complete OpenRouter sign-in. Please close this window and try again.'
          )
        );
    }
  };

  app.get(
    ['/auth/openrouter/callback/:flowId', '/auth/openrouter/callback/:flowId/'],
    handleOpenRouterCallback
  );

  app.post('/api/auth/openrouter/disconnect', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      openRouterSessions.delete(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // Live OpenRouter model catalog (300+ models, cached for 15 min)
  app.get('/api/openrouter/models', async (_req, res) => {
    const now = Date.now();
    if (cachedOpenRouterModels && now - cachedOpenRouterModels.fetchedAt < MODELS_CACHE_TTL_MS) {
      res.json({ models: cachedOpenRouterModels.models });
      return;
    }

    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/models');
      if (!upstream.ok) {
        throw new Error(`HTTP ${upstream.status}`);
      }
      const json = (await upstream.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          architecture?: { input_modalities?: string[]; modality?: string };
          pricing?: { prompt?: string; completion?: string };
        }>;
      };

      const models: ProviderModelOption[] = (json.data ?? [])
        .filter((m): m is Required<Pick<typeof m, 'id'>> & typeof m => typeof m.id === 'string')
        .map((m) => {
          const inputMods = m.architecture?.input_modalities ?? [];
          const modalityStr = m.architecture?.modality ?? '';
          const supportsVision =
            inputMods.includes('image') ||
            modalityStr.toLowerCase().includes('image') ||
            /vision|vl|gpt-4o|gpt-4\.1|claude-3|claude-4|claude-sonnet|claude-haiku|claude-opus|gemini|pixtral/i.test(
              m.id
            );
          const promptPrice = Number(m.pricing?.prompt);
          const perMillion =
            Number.isFinite(promptPrice) && promptPrice >= 0
              ? promptPrice === 0
                ? 'Free'
                : `$${(promptPrice * 1_000_000).toFixed(2)}/M in`
              : '';
          const note = [supportsVision ? 'Vision + text' : 'Text only', perMillion]
            .filter(Boolean)
            .join(' · ');
          return {
            id: m.id,
            label: (m.name || m.id).slice(0, 72),
            supportsVision,
            note,
          };
        })
        .sort((a, b) => a.label.localeCompare(b.label));

      cachedOpenRouterModels = { fetchedAt: now, models };
      res.json({ models });
    } catch {
      const fallback =
        getProviderCatalog().find((p) => p.id === 'openrouter')?.models ?? [];
      res.json({ models: fallback });
    }
  });

  /* ---------- Core Provider & AI Routes ---------- */

  app.get('/api/providers', (req, res) => {
    const orSession = getOpenRouterSession(req);
    const providers = getProviderCatalog({ openrouterConnected: Boolean(orSession) });
    const fallback = providers[0];
    const active = getActiveChoice() ?? { provider: fallback.id, model: fallback.defaultVisionModel };

    res.json({
      providers,
      openrouterAccount: orSession ? orSession.account : null,
      defaultVision: active,
      defaultRecipe: active,
    });
  });

  app.post('/api/ai/test', async (req, res) => {
    // The server decides which model to use (the .env default, or a test choice made on
    // the local dashboard); whatever model the browser sends is ignored.
    const active = getActiveChoice();
    if (!active) {
      res.status(503).json({ error: 'No AI model is set up on the server.' });
      return;
    }
    const provider = active.provider;
    const orSession = getOpenRouterSession(req);
    const catalog = getProviderCatalog({ openrouterConnected: Boolean(orSession) });
    const info = catalog.find((p) => p.id === provider);
    if (!info) {
      res.status(400).json({ error: 'Unknown provider selected.' });
      return;
    }
    const model = active.model;
    const t0 = Date.now();
    try {
      const result = await invokeAI({
        provider,
        model,
        prompt: 'Reply with only the word OK.',
        ...resolveCredentials(req, provider, orSession),
      });
      res.json({
        ok: true,
        provider: result.providerUsed,
        model: result.modelUsed,
        ms: Date.now() - t0,
        reply: result.text.trim().slice(0, 40),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      res.status(502).json({ ok: false, error: msg });
    }
  });

  app.post('/api/ai/read-receipt', async (req, res) => {
    // The server decides which model to use (the .env default, or a test choice made on
    // the local dashboard); whatever model the browser sends is ignored.
    const active = getActiveChoice();
    if (!active) {
      res.status(503).json({ error: 'No AI model is set up on the server.' });
      return;
    }
    const provider = active.provider;
    const orSession = getOpenRouterSession(req);
    const catalog = getProviderCatalog({ openrouterConnected: Boolean(orSession) });
    const info = catalog.find((p) => p.id === provider);
    if (!info) {
      res.status(400).json({ error: 'Unknown AI provider.' });
      return;
    }

    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : '';
    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: 'Please upload a JPG, PNG, or WebP photo.' });
      return;
    }
    if (!imageBase64 || imageBase64.length > 27_000_000) {
      res.status(400).json({ error: 'Receipt image is missing or exceeds the 20 MB limit.' });
      return;
    }

    const model = active.model;
    const t0 = Date.now();

    // The response is newline-delimited JSON, one object per line:
    //   {"progress":"reading"} / {"progress":"matching"}  as the scan moves through its steps,
    //   then {"result":{...}} or {"error":"..."}.
    // Scans can take over a minute (on-device models, or several people queued), and proxies
    // such as Cloudflare tunnels give up if no response starts within 100 seconds, so the first
    // line goes out right away and a blank line every 15 seconds keeps the connection alive.
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    const line = (obj: unknown) => res.write(`${JSON.stringify(obj)}\n`);
    line({ progress: 'reading' }); // also sends the headers right away
    const keepAlive = setInterval(() => res.write('\n'), 15_000);
    // Stop if the client goes away. (Not req 'close': that fires once the upload has been read.)
    res.on('close', () => clearInterval(keepAlive));
    const track = trackRequest(req, res, 'Receipt scan');
    const send = (body: Record<string, unknown>) => {
      clearInterval(keepAlive);
      if (typeof body.error === 'string') {
        track.fail(body.error);
      } else {
        const items = Array.isArray(body.items) ? (body.items as Array<{ is_food?: unknown }>) : [];
        track.done(`${items.length} lines read, ${items.filter((i) => i.is_food).length} food items`);
      }
      line(typeof body.error === 'string' ? { error: body.error } : { result: body });
      res.end();
    };

    try {
      if (provider === 'ollama') {
        // Two short steps instead of one 12K-token prompt; see server/localReceipt.ts.
        const local = await readReceiptLocal({
          model,
          image: { base64: imageBase64, mimeType },
          fk: FK,
          onProgress: (step) => line({ progress: step }),
        });
        send({
          store: local.store,
          purchase_date: local.purchase_date,
          items: local.items,
          providerUsed: 'ollama',
          modelUsed: local.modelUsed,
          seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)),
        });
        return;
      }

      const result = await invokeAI({
        provider,
        model,
        prompt: buildReceiptPrompt(),
        image: { base64: imageBase64, mimeType },
        jsonMode: true,
        ...resolveCredentials(req, provider, orSession),
      });

      const parsed = extractJsonFromText(result.text) as {
        store?: unknown;
        purchase_date?: unknown;
        items?: unknown;
      };

      if (!parsed || !Array.isArray(parsed.items)) {
        send({
          error: 'The AI model returned an unexpected receipt structure. Try again or pick another vision model.',
        });
        return;
      }

      send({
        store: typeof parsed.store === 'string' ? parsed.store : 'Unknown store',
        purchase_date: typeof parsed.purchase_date === 'string' ? parsed.purchase_date : null,
        items: parsed.items,
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong reading the receipt.';
      send({ error: msg });
    }
  });

  app.post('/api/ai/recipes', async (req, res) => {
    // The server decides which model to use (the .env default, or a test choice made on
    // the local dashboard); whatever model the browser sends is ignored.
    const active = getActiveChoice();
    if (!active) {
      res.status(503).json({ error: 'No AI model is set up on the server.' });
      return;
    }
    const provider = active.provider;
    const orSession = getOpenRouterSession(req);
    const catalog = getProviderCatalog({ openrouterConnected: Boolean(orSession) });
    const info = catalog.find((p) => p.id === provider);
    if (!info) {
      res.status(400).json({ error: 'Unknown AI provider.' });
      return;
    }

    const soonRaw = Array.isArray(req.body?.soon) ? req.body.soon : [];
    const restRaw = Array.isArray(req.body?.rest) ? req.body.rest : [];
    const diets = Array.isArray(req.body?.diets)
      ? req.body.diets.filter((d: unknown): d is string => typeof d === 'string').slice(0, 10)
      : [];
    const dislikes =
      typeof req.body?.dislikes === 'string' ? req.body.dislikes.slice(0, 120) : '';
    const fresh = Boolean(req.body?.fresh);

    const cleanItems = (arr: unknown[]): RecipePromptItem[] =>
      arr
        .slice(0, 40)
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => ({
          id: Number(x.id),
          name: String(x.name || '').slice(0, 80),
          daysText: String(x.daysText || '').slice(0, 40),
        }))
        .filter((x) => Number.isInteger(x.id) && x.name.length > 0);

    const soon = cleanItems(soonRaw);
    const rest = cleanItems(restRaw);

    if (!soon.length) {
      res.status(400).json({ error: 'Add at least one grocery item before generating recipes.' });
      return;
    }

    const model = active.model;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Start the stream now and send an SSE comment every 15s until the model starts writing,
    // so proxies like Cloudflare (100s limit) don't drop requests waiting behind other scans.
    // The client ignores comment lines.
    res.write(': connected\n\n');
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 15_000);
    res.on('close', () => clearInterval(keepAlive));

    const track = trackRequest(req, res, 'Recipes');
    const sendEvent = (event: string, data: unknown) => {
      if (event === 'done') {
        const list = (data as { recipes?: unknown[] }).recipes ?? [];
        track.done(`${list.length} recipe${list.length === 1 ? '' : 's'} suggested`);
      } else if (event === 'error') {
        track.fail(String((data as { error?: unknown }).error ?? 'Recipe request failed'));
      }
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await invokeAI({
        provider,
        model,
        prompt: buildRecipePrompt(soon, rest, diets, dislikes, fresh),
        jsonMode: true,
        ...resolveCredentials(req, provider, orSession),
        onChunk: (chunk) => {
          sendEvent('chunk', { text: chunk });
        },
      });

      const parsed = extractJsonFromText(result.text) as unknown;
      const listArr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { recipes?: unknown }).recipes)
          ? (parsed as { recipes: unknown[] }).recipes
          : null;

      if (!listArr) {
        sendEvent('error', { error: 'The recipe answer came back in an unexpected format. Try again.' });
        res.end();
        return;
      }

      const recipes = listArr.slice(0, 3).map((r) => {
        const rec = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
        return {
          title: String(rec.title || 'Recipe').slice(0, 80),
          minutes: Number(rec.minutes) || null,
          uses: (Array.isArray(rec.uses) ? rec.uses : [])
            .map(Number)
            .filter((n) => Number.isInteger(n)),
          pantry_staples: (Array.isArray(rec.pantry_staples) ? rec.pantry_staples : [])
            .map(String)
            .slice(0, 8),
          steps: (Array.isArray(rec.steps) ? rec.steps : []).map(String).slice(0, 8),
          why: String(rec.why || '').slice(0, 160),
        };
      });

      sendEvent('done', {
        recipes,
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
      });
      res.end();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong generating recipes.';
      sendEvent('error', { error: msg });
      res.end();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Grocery AI server listening on http://localhost:${PORT}`);
    setWarmUpImage(path.resolve(__dirname, 'public/samples/receipt_A_harvest_lane.jpg'));
    // Set by the "Start Grocery AI" launcher so phones can connect right away.
    if (process.env.START_TUNNEL === '1') startTunnel(PORT);
    const active = getActiveChoice();
    if (active?.provider === 'ollama') void warmUpOllamaModel(active.model);
  });
}

startServer();
