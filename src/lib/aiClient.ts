import type {
  ModelChoice,
  ProviderId,
  ProviderInfo,
  RawReceiptItem,
  RecipeSuggestion,
} from '../types';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export interface ProvidersResponse {
  providers: ProviderInfo[];
  defaultVision: ModelChoice;
  defaultRecipe: ModelChoice;
}

/** Which model the server uses by default (the app has no model picker). */
export async function fetchProviders(): Promise<ProvidersResponse> {
  const res = await fetch('/api/providers');
  if (!res.ok) {
    throw new Error('Could not load available AI providers from the server.');
  }
  return res.json();
}

export async function blobToBase64(blob: Blob): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('Could not read the receipt image.'));
        return;
      }
      const header = result.slice(0, comma);
      const mimeMatch = header.match(/data:([^;]+);base64/i);
      resolve({
        base64: result.slice(comma + 1),
        mimeType: mimeMatch?.[1] || blob.type || 'image/jpeg',
      });
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(blob);
  });
}

export interface ReadReceiptResponse {
  store: string;
  purchase_date: string | null;
  items: RawReceiptItem[];
  providerUsed: ProviderId;
  modelUsed: string;
  seconds: number;
}

/** The steps a scan goes through, in order. */
export type ScanStep = 'sending' | 'reading' | 'matching';

// Phone photos are ~12 megapixels. The on-device model turns that into far more tokens than
// its context window holds (and it's slow to upload over cellular), so shrink photos first.
// ~1.6 MP keeps receipt text legible: a 12 MP phone photo becomes about 1100 x 1470.
const MAX_PIXELS = 1_600_000;
const MAX_SIDE = 2400;

export async function shrinkPhoto(blob: Blob): Promise<Blob> {
  try {
    // 'from-image' applies the photo's EXIF rotation, so sideways phone photos come out upright.
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const scale = Math.min(
      1,
      Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)),
      MAX_SIDE / Math.max(bmp.width, bmp.height)
    );
    if (scale >= 1 && blob.size < 1_500_000) {
      bmp.close();
      return blob;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('resize failed'))), 'image/jpeg', 0.88)
    );
  } catch {
    return blob; // Fall back to the original photo if the browser can't resize it.
  }
}

/**
 * Send a receipt photo to the server and wait for the result. The server streams one JSON
 * object per line: {"progress": step} updates, then {"result": ...} or {"error": ...}.
 */
export async function readReceiptWithAI(
  blob: Blob,
  choice: ModelChoice,
  onProgress?: (step: ScanStep) => void
): Promise<ReadReceiptResponse> {
  onProgress?.('sending');
  const { base64, mimeType } = await blobToBase64(await shrinkPhoto(blob));
  const res = await fetch('/api/ai/read-receipt', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      provider: choice.provider,
      model: choice.model,
      imageBase64: base64,
      mimeType,
    }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({ error: `Server error (HTTP ${res.status}).` }));
    throw new Error(data.error || 'Something went wrong reading the receipt.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = done ? '' : (lines.pop() ?? '');
    for (const raw of lines) {
      if (!raw.trim()) continue; // keep-alive
      const msg = JSON.parse(raw) as { progress?: ScanStep; result?: ReadReceiptResponse; error?: string };
      if (msg.error) throw new Error(msg.error);
      if (msg.result) return msg.result;
      if (msg.progress) onProgress?.(msg.progress);
    }
    if (done) break;
  }
  throw new Error('The connection closed before the receipt was read. Please try again.');
}

export interface StreamRecipesPayload {
  provider: ProviderId;
  model: string;
  soon: Array<{ id: number; name: string; daysText: string }>;
  rest: Array<{ id: number; name: string; daysText: string }>;
  diets: string[];
  dislikes: string;
  fresh: boolean;
}

export async function streamRecipesWithAI(
  payload: StreamRecipesPayload,
  onChunk: (chunkText: string) => void
): Promise<{
  recipes: RecipeSuggestion[];
  providerUsed: ProviderId;
  modelUsed: string;
}> {
  const res = await fetch('/api/ai/recipes', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Failed to generate recipes.' }));
    throw new Error(err.error || 'Failed to generate recipes.');
  }

  if (!res.body) {
    throw new Error('Empty response stream from server.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = '';
  let finalResult: {
    recipes: RecipeSuggestion[];
    providerUsed: ProviderId;
    modelUsed: string;
  } | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const block of parts) {
      const lines = block.split('\n');
      currentEvent = '';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);
      if (currentEvent === 'chunk' && typeof parsed.text === 'string') {
        onChunk(parsed.text);
      } else if (currentEvent === 'error') {
        throw new Error(parsed.error || 'Failed to generate recipes.');
      } else if (currentEvent === 'done') {
        finalResult = parsed;
      }
    }
  }

  if (!finalResult) {
    throw new Error('The recipe stream ended before completing. Try again.');
  }
  return finalResult;
}
