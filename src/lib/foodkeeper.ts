import fkRaw from '../data/foodkeeper_compact.json';
import keysRaw from '../data/answer_keys.json';
import type {
  AccuracyReport,
  AnswerKey,
  ExpirySource,
  FoodStage,
  GroceryItem,
  RecipeSuggestion,
  ReviewRow,
  SampleReceipt,
  StorageZone,
  UrgencyTone,
} from '../types';

export type FoodKeeperRow = [
  string,
  string,
  [number, number] | null,
  [number, number] | null,
  [number, number] | null,
];

export const FK: FoodKeeperRow[] = fkRaw as FoodKeeperRow[];

export const ZONES: StorageZone[] = ['fridge', 'pantry', 'freezer'];
const ZONE_INDEX: Record<StorageZone, 2 | 3 | 4> = {
  fridge: 2,
  pantry: 3,
  freezer: 4,
};

export const SUGGEST_DAYS = 7;

export const DIETS = [
  'Vegetarian',
  'Vegan',
  'Pescatarian',
  'Gluten-free',
  'Dairy-free',
  'Nut allergy',
] as const;

export const fkIndexByName = new Map<string, number>(
  FK.map((r, i) => [r[0].toLowerCase(), i])
);

const SHORT_NAMES: Record<string, string> = {
  A: 'Harvest Lane',
  B: 'Capitol Fresh',
  C: 'Riverside (hard)',
};

function toPurchaseIso(mmddyy: string): string {
  const [m, d, yRaw] = mmddyy.split('/');
  let y = Number(yRaw);
  if (y < 100) y += 2000;
  return `${String(y).padStart(4, '0')}-${String(Number(m)).padStart(2, '0')}-${String(Number(d)).padStart(2, '0')}`;
}

export const SAMPLES: SampleReceipt[] = (keysRaw as Array<Omit<AnswerKey, 'purchase_iso'>>).map(
  (k) => ({
    id: k.id,
    short: SHORT_NAMES[k.id] || k.id,
    imgUrl: `/samples/${k.file.replace('.png', '.jpg')}`,
    key: {
      ...k,
      purchase_iso: toPurchaseIso(k.purchase_date),
    },
  })
);

/* ---------- Dates & formatting ---------- */

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function realToday(): string {
  const d = new Date();
  return toIsoDate(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
}

export function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return toIsoDate(d);
}

export function diffDays(a: string, b: string): number {
  return Math.round(
    (new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) / 864e5
  );
}

export function niceDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatMoney(n: number): string {
  return '$' + (Math.round(n * 100) / 100).toFixed(2);
}

/* ---------- FoodKeeper lookups ---------- */

export function zoneRange(fkId: number | null, zone: StorageZone): [number, number] | null {
  if (fkId == null || !FK[fkId]) return null;
  return FK[fkId][ZONE_INDEX[zone]];
}

export function bestZone(fkId: number | null): StorageZone {
  if (fkId == null || !FK[fkId]) return 'fridge';
  for (const z of ['fridge', 'pantry'] as const) {
    if (FK[fkId][ZONE_INDEX[z]]) return z;
  }
  return 'fridge';
}

export function rangeText(r: [number, number] | null): string | null {
  if (!r) return null;
  return r[0] === r[1] ? `${r[0]} days` : `${r[0]}–${r[1]} days`;
}

export function rowExpiry(
  r: ReviewRow,
  purchaseDate: string
): { date: string; source: ExpirySource; range: [number, number] | null } {
  if (r.labelDate) {
    return { date: r.labelDate, source: 'label', range: null };
  }
  const rg = zoneRange(r.fkId, r.storage);
  if (!rg) {
    return { date: addDays(purchaseDate, SUGGEST_DAYS), source: 'suggested', range: null };
  }
  return { date: addDays(purchaseDate, rg[0]), source: 'usda', range: rg };
}

/* ---------- Item status & urgency ---------- */

export function wasteOf(i: GroceryItem): number {
  if (i.status !== 'tossed') return 0;
  return i.partial ? Math.round(Math.round(i.price * 100) / 2) / 100 : i.price;
}

export function stageOf(daysLeft: number): FoodStage {
  if (daysLeft < 0) return 'past';
  if (daysLeft <= 2) return 'urgent';
  if (daysLeft <= 5) return 'expiring';
  return 'fresh';
}

export function toneOf(daysLeft: number): UrgencyTone {
  if (daysLeft <= 2) return 'red';
  if (daysLeft <= 5) return 'amber';
  return 'green';
}

export function daysText(d: number): string {
  if (d < 0) return `Past date by ${-d} day${d === -1 ? '' : 's'}`;
  if (d === 0) return 'Use today';
  return `${d} day${d === 1 ? '' : 's'} left`;
}

/* ---------- Golden-set receipt accuracy scoring ---------- */

function normLine(s: string): string {
  return String(s)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function scoreAgainstKey(sampleId: string, rows: ReviewRow[]): AccuracyReport | null {
  const sample = SAMPLES.find((x) => x.id === sampleId);
  if (!sample) return null;
  const key = sample.key;
  const used = new Set<number>();
  const misses: string[] = [];
  const wrongMatch: string[] = [];
  const falseAdds: string[] = [];
  let found = 0;
  let matched = 0;

  for (const f of key.food_items) {
    let best = -1;
    rows.forEach((r, i) => {
      if (used.has(i) || !r.include) return;
      const priceOk = Math.abs(r.price - f.price) < 0.015;
      const lineOk = normLine(r.line).includes(normLine(f.receipt_line).slice(0, 6));
      if (priceOk && (lineOk || best < 0)) best = i;
    });
    if (best < 0) {
      misses.push(f.receipt_line);
      continue;
    }
    used.add(best);
    found++;
    const fkId = rows[best].fkId;
    const got = fkId != null && FK[fkId] ? FK[fkId][0] : '(no match)';
    if ([f.foodkeeper, ...f.also_accept].some((n) => n.toLowerCase() === got.toLowerCase())) {
      matched++;
    } else {
      wrongMatch.push(`${f.receipt_line}: expected “${f.foodkeeper}”, got “${got}”`);
    }
  }

  rows.forEach((r, i) => {
    if (r.include && !used.has(i)) {
      falseAdds.push(`${r.line} (${formatMoney(r.price)})`);
    }
  });

  const n = key.food_items.length;
  return {
    n,
    found,
    matched,
    misses,
    wrongMatch,
    falseAdds,
    summary: {
      itemsFound: `${found}/${n}`,
      usdaMatch: `${matched}/${n}`,
      wrongAdds: falseAdds.length,
      perfect: found === n && matched === n && falseAdds.length === 0,
    },
  };
}

/* ---------- Software safety checks for recipes ---------- */

const MEAT =
  /(beef|chicken|pork|turkey|lamb|veal|bison|goat|ham|bacon|sausage|salmon|fish|tuna|shrimp|crab|lobster|seafood)/i;
const FISH = /(salmon|fish|tuna|shrimp|crab|lobster|seafood)/i;
const DAIRY = /(milk|cheese|yogurt|cream|butter|half and half|mozzarella|cheddar)/i;
const NUTS = /(nut|almond|peanut|cashew|walnut|pecan|pistachio)/i;

export function dietFlags(
  rec: RecipeSuggestion,
  byIndex: Map<number, GroceryItem>,
  diets: string[]
): string[] {
  const flags: string[] = [];
  const names = rec.uses
    .map((id) => byIndex.get(id)?.name || '')
    .concat(rec.pantry_staples || [])
    .join(' | ');

  if ((diets.includes('Vegetarian') || diets.includes('Vegan')) && MEAT.test(names)) {
    flags.push('uses meat or fish, but your profile is vegetarian');
  }
  if (diets.includes('Pescatarian') && MEAT.test(names.replace(FISH, ''))) {
    flags.push('uses meat, but your profile is pescatarian');
  }
  if ((diets.includes('Vegan') || diets.includes('Dairy-free')) && DAIRY.test(names)) {
    flags.push('uses dairy, but your profile avoids it');
  }
  if (diets.includes('Nut allergy') && NUTS.test(names)) {
    flags.push('mentions nuts, but your profile lists a nut allergy');
  }
  const missing = rec.uses.filter((id) => !byIndex.has(id));
  if (missing.length) {
    flags.push("lists an item that isn't in your fridge");
  }
  return flags;
}
