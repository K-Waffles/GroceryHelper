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

export async function readReceiptWithAI(
  blob: Blob,
  choice: ModelChoice
): Promise<ReadReceiptResponse> {
  const { base64, mimeType } = await blobToBase64(blob);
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
  const data = await res.json().catch(() => ({ error: `Server error (HTTP ${res.status}).` }));
  // The server answers 200 immediately and reports late failures as {"error": ...}.
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Something went wrong reading the receipt.');
  }
  return data as ReadReceiptResponse;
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
