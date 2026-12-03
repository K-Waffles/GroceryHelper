/**
 * Receipt reading tuned for small on-device models (Ollama).
 *
 * The cloud prompt embeds the full USDA FoodKeeper list (~9K tokens). Laptop GPUs read
 * input slowly (~40 tokens/s on an M2), so that single prompt takes 5+ minutes locally.
 * Instead we split the job into two short calls:
 *   1. Vision: read the receipt lines (no FoodKeeper list in the prompt).
 *   2. Text: for each food, pick a FoodKeeper match from a small server-built shortlist.
 */
import { extractJsonFromText, invokeAI } from './aiRouter.ts';

export type FoodKeeperRow = [
  string,
  string,
  [number, number] | null,
  [number, number] | null,
  [number, number] | null,
];

interface ReadItem {
  line?: unknown;
  name?: unknown;
  price?: unknown;
  is_food?: unknown;
  exclude_reason?: unknown;
  storage?: unknown;
}

export interface LocalReceiptResult {
  store: string;
  purchase_date: string | null;
  items: Array<Record<string, unknown>>;
  modelUsed: string;
}

const SHORTLIST_SIZE = 8;

function buildReadPrompt(): string {
  return `You are the receipt reader inside Grocery AI. The image is a photo of a grocery receipt.
Return ONLY one JSON object, no other text.

Rules:
- List every product line printed on the receipt exactly once, in order, including non-food products, fees, discounts, coupons and voided lines. Do not list subtotal, tax, total, payment, change or loyalty-summary lines.
- For a product sold by weight or count (a second line like "1.62 lb @ 4.79/lb"), report ONE item whose price is the extended line price.
- "line" = the product text as printed. "name" = a plain-English grocery name (e.g. "ORG BRCLI CRWN" -> "Organic broccoli crowns").
- is_food = true only for food or drink the household will store and eat. Otherwise set is_food = false and exclude_reason to one of: "non-food", "fee", "discount", "coupon", "voided" (an item voided later on the receipt AND the void line itself).
- storage = where the item is kept at home: "fridge", "pantry" or "freezer".
- purchase_date: the receipt date as YYYY-MM-DD, or null if unreadable.
- Never copy card numbers, member numbers, people's names or authorization codes.

JSON shape:
{"store":"STORE NAME","purchase_date":"2026-11-28","items":[{"line":"BROCCOLI CROWNS","name":"Broccoli crowns","price":2.49,"is_food":true,"exclude_reason":null,"storage":"fridge"}]}`;
}

/* ---------- FoodKeeper shortlist (word overlap, weighted by rarity) ---------- */

const STOP_WORDS = new Set([
  'org', 'organic', 'large', 'small', 'medium', 'fresh', 'pack', 'each', 'the', 'and', 'with',
  'whole', 'plain', 'natural', 'brand', 'value', 'store', 'family', 'size', 'bunch', 'count',
]);
// FoodKeeper variants that should rank lower unless the item mentions them.
const VARIANT_WORDS = ['canned', 'frozen', 'dried', 'cooked', 'homemade', 'commercially', 'opened', 'mix'];

function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('oes')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

// Common grocery words that never appear in FoodKeeper names, mapped to words that do.
const SYNONYMS: Record<string, string[]> = {
  salad: ['lettuce', 'green'],
  greens: ['lettuce', 'green'],
  arugula: ['lettuce', 'green'],
  romaine: ['lettuce'],
  soda: ['soft', 'drink'],
  sourdough: ['bread'],
  boule: ['bread'],
  baguette: ['bread'],
  loaf: ['bread'],
  ciabatta: ['bread'],
  brioche: ['bread'],
  jalapeno: ['hot', 'pepper'],
  serrano: ['hot', 'pepper'],
  habanero: ['hot', 'pepper'],
  chili: ['hot', 'pepper'],
};

function tokens(text: string, expandSynonyms = false): string[] {
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).filter(
    (w) => w.length >= 3 && !STOP_WORDS.has(w)
  );
  const expanded = expandSynonyms ? words.flatMap((w) => [w, ...(SYNONYMS[w] ?? [])]) : words;
  return expanded.map(stem);
}

interface FkIndex {
  rows: Array<{ name: Set<string>; category: Set<string>; lowerName: string }>;
  idf: Map<string, number>;
}

let cachedIndex: { fk: FoodKeeperRow[]; index: FkIndex } | null = null;

function getIndex(fk: FoodKeeperRow[]): FkIndex {
  if (cachedIndex?.fk === fk) return cachedIndex.index;
  const rows = fk.map((r) => ({
    name: new Set(tokens(r[0])),
    category: new Set(tokens(r[1])),
    lowerName: r[0].toLowerCase(),
  }));
  const df = new Map<string, number>();
  for (const r of rows) for (const t of r.name) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = new Map<string, number>();
  for (const [t, n] of df) idf.set(t, Math.log(1 + rows.length / n));
  const index = { rows, idf };
  cachedIndex = { fk, index };
  return index;
}

function isSubsequence(short: string, long: string): boolean {
  let i = 0;
  for (const ch of long) if (ch === short[i]) i++;
  return i === short.length;
}

/** 1 = same word or prefix, 0.8 = receipt-style abbreviation, 0 = no match. */
function matchStrength(itemWord: string, fkWord: string): number {
  if (itemWord === fkWord) return 1;
  // Prefix match catches partial abbreviations ("brocc" / "broccoli") without matching tiny words.
  if (Math.min(itemWord.length, fkWord.length) >= 4 && (itemWord.startsWith(fkWord) || fkWord.startsWith(itemWord))) {
    return 1;
  }
  // Receipt abbreviations drop letters but keep order: "clntro" -> "cilantro", "ygrt" -> "yogurt".
  if (
    itemWord.length >= 4 &&
    fkWord.length > itemWord.length &&
    fkWord.length <= itemWord.length * 2.5 &&
    itemWord[0] === fkWord[0] &&
    isSubsequence(itemWord, fkWord)
  ) {
    return 0.8;
  }
  return 0;
}

export function shortlistFoodKeeper(fk: FoodKeeperRow[], itemText: string, size = SHORTLIST_SIZE): number[] {
  const { rows, idf } = getIndex(fk);
  const itemTokens = [...new Set(tokens(itemText, true))];
  if (!itemTokens.length) return [];
  const lowerItem = itemText.toLowerCase();

  const scored: Array<[number, number]> = [];
  rows.forEach((row, id) => {
    let score = 0;
    for (const t of itemTokens) {
      let best = 0;
      for (const n of row.name) {
        const strength = matchStrength(t, n);
        if (strength > 0) best = Math.max(best, strength * (idf.get(n) ?? 1));
      }
      score += best;
      for (const c of row.category) {
        if (matchStrength(t, c) === 1) {
          score += 0.3;
          break;
        }
      }
    }
    if (score <= 0) return;
    for (const v of VARIANT_WORDS) {
      if (row.lowerName.includes(v) && !lowerItem.includes(v)) score -= 0.5;
    }
    scored.push([id, score]);
  });

  scored.sort((a, b) => b[1] - a[1]);
  return scored.slice(0, size).map(([id]) => id);
}

/* ---------- Fixing small-model reading mistakes ---------- */

// A detail line under a product ("2 @ 1.29", "0.84 lb @ 12.99/lb"), not a product itself.
const QUANTITY_LINE_RE = /^\s*\d+(\.\d+)?\s*(lb|lbs|kg|g|oz|ea|ct)?\s*@/i;
const VOID_RE = /^\s*void\b\s*/i;
const COUPON_RE = /^\s*(cpn|coupon|mfr\s*cpn|mfg\s*cpn)\b/i;

function normalizeLine(line: unknown): string {
  return String(line ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
}

/**
 * Small models follow the exclusion rules loosely: they list quantity detail lines as items,
 * and label voids/coupons correctly but still mark them is_food. These rules are reliable
 * because receipts print these lines in fixed formats.
 */
export function cleanReadItems(items: ReadItem[]): ReadItem[] {
  const kept = items
    .filter((item) => !QUANTITY_LINE_RE.test(String(item.line ?? '')))
    .map((item) => ({ ...item }));

  kept.forEach((item, idx) => {
    const line = String(item.line ?? '');
    const price = Number(item.price);
    const reason = typeof item.exclude_reason === 'string' && item.exclude_reason !== 'null' ? item.exclude_reason : null;

    if (VOID_RE.test(line)) {
      item.is_food = false;
      item.exclude_reason = 'voided';
      // Also exclude the earlier product line this void cancels.
      const target = normalizeLine(line.replace(VOID_RE, ''));
      const original = kept.slice(0, idx).reverse().find((o) => normalizeLine(o.line) === target && o.is_food);
      if (original) {
        original.is_food = false;
        original.exclude_reason = 'voided';
      }
    } else if (COUPON_RE.test(line)) {
      item.is_food = false;
      item.exclude_reason = 'coupon';
    } else if (Number.isFinite(price) && price < 0) {
      item.is_food = false;
      item.exclude_reason = reason ?? 'discount';
    } else if (reason) {
      item.is_food = false;
      item.exclude_reason = reason;
    } else {
      item.exclude_reason = null;
    }
  });
  return kept;
}

/* ---------- Two-step reader ---------- */

function buildMatchPrompt(
  fk: FoodKeeperRow[],
  foods: Array<{ idx: number; name: string; line: string; candidates: number[] }>
): string {
  const blocks = foods
    .map((f) => {
      const opts = f.candidates.map((id) => `   ${id}|${fk[id][0]}|${fk[id][1]}`).join('\n');
      return `Item ${f.idx}: ${f.name} (receipt: ${f.line})\n${opts}`;
    })
    .join('\n\n');
  return `Match each grocery item to the closest USDA FoodKeeper food from ITS OWN candidate list ("id|food|category").
The text printed on the receipt is the most reliable clue: the plain-English name before it may be a misreading of an abbreviation (e.g. "CLNTRO" is cilantro, not clementine).
Prefer fresh foods over canned, frozen, dried or cooked versions unless the item says otherwise.
If none of the candidates is the same kind of food, use null.

${blocks}

Reply with ONLY JSON:
{"matches":[{"item":0,"foodkeeper_id":123,"confidence":"high"}]}
confidence is "high", "medium" or "low".`;
}

export async function readReceiptLocal(opts: {
  model: string;
  image: { base64: string; mimeType: string };
  fk: FoodKeeperRow[];
  /** Called when the scan moves on to matching foods (step 2). */
  onProgress?: (step: 'matching') => void;
}): Promise<LocalReceiptResult> {
  // Step 1: read the receipt.
  const read = await invokeAI({
    provider: 'ollama',
    model: opts.model,
    prompt: buildReadPrompt(),
    image: opts.image,
    jsonMode: true,
    temperature: 0,
  });
  const parsed = extractJsonFromText(read.text) as { store?: unknown; purchase_date?: unknown; items?: unknown };
  if (!parsed || !Array.isArray(parsed.items)) {
    throw new Error('The on-device model returned an unexpected receipt structure. Try scanning again.');
  }
  const items = cleanReadItems((parsed.items as ReadItem[]).filter((i) => i && typeof i === 'object'));

  // Step 2: match foods to FoodKeeper from a short candidate list each.
  opts.onProgress?.('matching');
  const foods = items
    .map((item, idx) => {
      const name = String(item.name ?? '').slice(0, 80);
      const line = String(item.line ?? '').slice(0, 80);
      return { idx, name, line, candidates: item.is_food ? shortlistFoodKeeper(opts.fk, `${name} ${line}`) : [] };
    })
    .filter((f) => f.candidates.length > 0);

  const matches = new Map<number, { id: number | null; confidence: string }>();
  if (foods.length) {
    try {
      const res = await invokeAI({
        provider: 'ollama',
        model: opts.model,
        prompt: buildMatchPrompt(opts.fk, foods),
        jsonMode: true,
        temperature: 0,
      });
      const m = extractJsonFromText(res.text) as { matches?: unknown } | unknown[];
      const list = Array.isArray(m) ? m : Array.isArray((m as { matches?: unknown })?.matches) ? (m as { matches: unknown[] }).matches : [];
      for (const raw of list) {
        const r = raw as { item?: unknown; foodkeeper_id?: unknown; confidence?: unknown };
        const idx = Number(r.item);
        const food = foods.find((f) => f.idx === idx);
        if (!food) continue;
        const id = r.foodkeeper_id === null ? null : Number(r.foodkeeper_id);
        // Only accept ids that were actually offered for this item.
        const valid = id === null || (Number.isInteger(id) && food.candidates.includes(id));
        matches.set(idx, {
          id: valid ? id : food.candidates[0],
          confidence: valid && typeof r.confidence === 'string' ? r.confidence : 'low',
        });
      }
    } catch {
      // Fall back to the top shortlist entry below.
    }
    for (const f of foods) {
      if (!matches.has(f.idx)) matches.set(f.idx, { id: f.candidates[0], confidence: 'low' });
    }
  }

  return {
    store: typeof parsed.store === 'string' ? parsed.store : 'Unknown store',
    purchase_date: typeof parsed.purchase_date === 'string' ? parsed.purchase_date : null,
    items: items.map((item, idx) => {
      const match = matches.get(idx);
      return {
        ...item,
        foodkeeper_id: match?.id ?? null,
        match_confidence: match?.confidence ?? (item.is_food ? 'low' : null),
      };
    }),
    modelUsed: read.modelUsed,
  };
}
