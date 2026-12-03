export type TabId = 'fridge' | 'scan' | 'recipes' | 'waste' | 'settings';
export type StorageZone = 'fridge' | 'pantry' | 'freezer';
export type ExpirySource = 'usda' | 'label' | 'suggested';
export type ItemStatus = 'active' | 'eaten' | 'tossed';
export type FoodStage = 'past' | 'urgent' | 'expiring' | 'fresh';
export type UrgencyTone = 'red' | 'amber' | 'green';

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

export interface OpenRouterAccountMeta {
  connected: boolean;
  label: string;
  limitRemaining: number | null;
  isFreeTier: boolean;
}

export interface ModelChoice {
  provider: ProviderId;
  model: string;
}

export interface AIConfig {
  vision: ModelChoice;
  recipe: ModelChoice;
}

export interface GroceryItem {
  id: string;
  name: string;
  line: string;
  store: string;
  price: number;
  fkId: number | null;
  storage: StorageZone;
  bought: string; // YYYY-MM-DD
  expires: string; // YYYY-MM-DD
  source: ExpirySource;
  range: [number, number] | null;
  status: ItemStatus;
  closedOn?: string;
  partial?: boolean;
}

export interface ReceiptLog {
  store: string;
  date: string;
  count: number;
  sample: string | null;
}

export interface TestLogEntry {
  at: string;
  receipt: string;
  model: string;
  provider?: string;
  seconds: number;
  itemsFound: string;
  usdaMatch: string;
  wrongAdds: number;
  perfect: boolean;
}

export interface DietProfile {
  diets: string[];
  dislikes: string;
}

export interface AppState {
  profile: DietProfile;
  ai: AIConfig;
  today: string | null;
  items: GroceryItem[];
  answered: Record<string, string[]>;
  receipts: ReceiptLog[];
  tests: TestLogEntry[];
  tab: TabId;
  snoozed: Record<string, string[]>;
  later: string | null;
  haul: { date: string; ids: string[] } | null;
  demo: boolean;
}

export interface RawReceiptItem {
  line?: string;
  name?: string;
  price?: number;
  is_food?: boolean;
  exclude_reason?: string | null;
  foodkeeper_id?: number | null;
  storage?: string | null;
  match_confidence?: string;
}

export interface ReviewRow {
  k: number;
  include: boolean;
  line: string;
  name: string;
  price: number;
  reason: string | null;
  fkId: number | null;
  storage: StorageZone;
  conf: 'high' | 'medium' | 'low';
  labelDate: string;
}

export interface AccuracyReport {
  n: number;
  found: number;
  matched: number;
  misses: string[];
  wrongMatch: string[];
  falseAdds: string[];
  summary: {
    itemsFound: string;
    usdaMatch: string;
    wrongAdds: number;
    perfect: boolean;
  };
}

export interface ScanSession {
  blob: Blob | null;
  url: string;
  sampleId: string | null;
  phase: 'ready' | 'reading' | 'review';
  /** While reading: the current step, and when the scan started (ms since epoch). */
  step?: 'sending' | 'reading' | 'matching';
  startedAt?: number;
  dateToday: boolean;
  store?: string;
  purchase?: string;
  rows?: ReviewRow[];
  error?: string | null;
  model?: string;
  provider?: string;
  seconds?: number;
  simulated?: boolean;
  accuracy?: AccuracyReport | null;
}

export interface RecipeSuggestion {
  title: string;
  minutes: number | null;
  uses: number[];
  pantry_staples: string[];
  steps: string[];
  why: string;
}

export interface RecipesState {
  loading: boolean;
  streamText: string;
  list: RecipeSuggestion[] | null;
  model?: string;
  provider?: string;
  error?: string | null;
}

export interface AnswerKeyFoodItem {
  receipt_line: string;
  name: string;
  price: number;
  foodkeeper: string;
  also_accept: string[];
}

export interface AnswerKeyExcludedItem {
  receipt_line: string;
  why_excluded: string;
}

export interface AnswerKey {
  id: string;
  file: string;
  store: string;
  purchase_date: string;
  purchase_iso: string;
  difficulty: string;
  subtotal: number;
  tax: number;
  food_items: AnswerKeyFoodItem[];
  should_be_excluded: AnswerKeyExcludedItem[];
}

export interface SampleReceipt {
  id: string;
  short: string;
  imgUrl: string;
  key: AnswerKey;
}
