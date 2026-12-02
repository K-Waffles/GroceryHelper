import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  disconnectOpenRouter,
  fetchOpenRouterModels,
  fetchProviders,
  readReceiptWithAI,
  setOpenRouterSessionToken,
  startOpenRouterOAuth,
  streamRecipesWithAI,
} from './lib/aiClient';
import { FACTS, foodLook } from './lib/foodFacts';
import {
  FK,
  SAMPLES,
  ZONES,
  addDays,
  bestZone,
  daysText,
  diffDays,
  fkIndexByName,
  formatMoney,
  niceDate,
  realToday,
  rowExpiry,
  scoreAgainstKey,
  stageOf,
  wasteOf,
  zoneRange,
} from './lib/foodkeeper';
import type {
  AppState,
  GroceryItem,
  ModelChoice,
  OpenRouterAccountMeta,
  ProviderInfo,
  ProviderModelOption,
  RawReceiptItem,
  RecipeSuggestion,
  RecipesState,
  ReviewRow,
  SampleReceipt,
  ScanSession,
  StorageZone,
  TabId,
} from './types';
import { FridgeView } from './components/FridgeView';
import { ScanView } from './components/ScanView';
import { RecipesView } from './components/RecipesView';
import { WasteView } from './components/WasteView';
import { SettingsView } from './components/SettingsView';

const STORAGE_KEY = 'grocery-ai-open-v1';

const DEFAULT_AI = {
  vision: { provider: 'gemini' as const, model: 'gemini-4-hydrogen' },
  recipe: { provider: 'gemini' as const, model: 'gemini-4-hydrogen' },
};

function createBlankState(): AppState {
  return {
    profile: { diets: [], dislikes: '' },
    ai: {
      vision: { ...DEFAULT_AI.vision },
      recipe: { ...DEFAULT_AI.recipe },
    },
    today: null,
    items: [],
    answered: {},
    receipts: [],
    tests: [],
    tab: 'fridge',
    snoozed: {},
    later: null,
    haul: null,
    demo: true,
  };
}

function loadInitialState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createBlankState();
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items)) {
      return {
        ...createBlankState(),
        ...parsed,
        profile: { ...createBlankState().profile, ...(parsed.profile || {}) },
        ai: {
          vision: { ...DEFAULT_AI.vision, ...(parsed.ai?.vision || {}) },
          recipe: { ...DEFAULT_AI.recipe, ...(parsed.ai?.recipe || {}) },
        },
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  return createBlankState();
}

const NAV_TABS: Array<{ id: TabId; label: string }> = [
  { id: 'fridge', label: 'Fridge' },
  { id: 'scan', label: 'Scan' },
  { id: 'recipes', label: 'Recipes' },
  { id: 'waste', label: 'Waste' },
  { id: 'settings', label: 'Settings' },
];

export default function App() {
  const [state, setState] = useState<AppState>(loadInitialState);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [openRouterAccount, setOpenRouterAccount] = useState<OpenRouterAccountMeta | null>(null);
  const [openRouterModels, setOpenRouterModels] = useState<ProviderModelOption[]>([]);
  const [openRouterConnecting, setOpenRouterConnecting] = useState(false);
  const [popupBlockedUrl, setPopupBlockedUrl] = useState<string | null>(null);

  const [scan, setScan] = useState<ScanSession | null>(null);
  const [recipes, setRecipes] = useState<RecipesState>({
    loading: false,
    streamText: '',
    list: null,
    error: null,
  });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3000);
  }, []);

  // Persist non-sensitive app state to localStorage (never OAuth session tokens)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [state]);

  const refreshProviders = useCallback(
    async (preferOpenRouter = false) => {
      try {
        const data = await fetchProviders();
        setProviders(data.providers);
        setOpenRouterAccount(data.openrouterAccount);
        setState((prev) => {
          if (preferOpenRouter) {
            const orProv = data.providers.find((p) => p.id === 'openrouter');
            if (orProv?.configured) {
              return {
                ...prev,
                ai: {
                  vision:
                    prev.ai.vision.provider === 'openrouter'
                      ? prev.ai.vision
                      : { provider: 'openrouter', model: orProv.defaultVisionModel },
                  recipe:
                    prev.ai.recipe.provider === 'openrouter'
                      ? prev.ai.recipe
                      : { provider: 'openrouter', model: orProv.defaultRecipeModel },
                },
              };
            }
          }
          const visionProv = data.providers.find((p) => p.id === prev.ai.vision.provider);
          const recipeProv = data.providers.find((p) => p.id === prev.ai.recipe.provider);
          const nextVision =
            visionProv && visionProv.configured ? prev.ai.vision : data.defaultVision;
          const nextRecipe =
            recipeProv && recipeProv.configured ? prev.ai.recipe : data.defaultRecipe;
          if (
            nextVision.provider === prev.ai.vision.provider &&
            nextVision.model === prev.ai.vision.model &&
            nextRecipe.provider === prev.ai.recipe.provider &&
            nextRecipe.model === prev.ai.recipe.model
          ) {
            return prev;
          }
          return {
            ...prev,
            ai: { vision: nextVision, recipe: nextRecipe },
          };
        });
      } catch {
        // Keep current defaults if offline
      }
    },
    []
  );

  useEffect(() => {
    refreshProviders(false);
  }, [refreshProviders]);

  // Listen for OpenRouter OAuth PKCE popup callback messages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const isTrustedOrigin =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:');
      if (!isTrustedOrigin) return;

      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'OPENROUTER_AUTH_SUCCESS' && typeof data.sessionToken === 'string') {
        setOpenRouterSessionToken(data.sessionToken);
        setOpenRouterConnecting(false);
        setPopupBlockedUrl(null);
        if (data.account) {
          setOpenRouterAccount(data.account as OpenRouterAccountMeta);
        }
        refreshProviders(true);
        fetchOpenRouterModels().then((models) => {
          if (models.length) setOpenRouterModels(models);
        });
        showToast('OpenRouter account connected — 300+ models ready');
      } else if (data.type === 'OPENROUTER_AUTH_ERROR') {
        setOpenRouterConnecting(false);
        showToast(typeof data.error === 'string' ? data.error : 'OpenRouter sign-in did not complete.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [refreshProviders, showToast]);

  const handleConnectOpenRouter = useCallback(async () => {
    setOpenRouterConnecting(true);
    setPopupBlockedUrl(null);
    try {
      const { authUrl } = await startOpenRouterOAuth();
      const popup = window.open(authUrl, 'openrouter_oauth', 'width=600,height=720');
      if (!popup) {
        setOpenRouterConnecting(false);
        setPopupBlockedUrl(authUrl);
        setState((prev) => ({ ...prev, tab: 'settings' }));
        showToast('Popup blocked — use the OpenRouter sign-in link in Settings');
        return;
      }
      // Clear connecting state if user closes popup manually
      const poll = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(poll);
          setOpenRouterConnecting(false);
        }
      }, 600);
    } catch (err: unknown) {
      setOpenRouterConnecting(false);
      showToast(err instanceof Error ? err.message : 'Could not start OpenRouter sign-in.');
    }
  }, [showToast]);

  const handleDisconnectOpenRouter = useCallback(async () => {
    await disconnectOpenRouter();
    setOpenRouterAccount(null);
    setPopupBlockedUrl(null);
    await refreshProviders(false);
    showToast('OpenRouter disconnected — switched back to built-in Gemini');
  }, [refreshProviders, showToast]);

  const todayIso = state.today || realToday();

  const activeItems = useMemo(
    () => state.items.filter((i) => i.status === 'active'),
    [state.items]
  );

  const urgentItems = useMemo(
    () =>
      activeItems
        .filter((i) => stageOf(diffDays(i.expires, todayIso)) === 'urgent')
        .sort((a, b) => diffDays(a.expires, todayIso) - diffDays(b.expires, todayIso)),
    [activeItems, todayIso]
  );

  const setTab = (tab: TabId) => {
    setState((prev) => ({ ...prev, tab }));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  /* ---------- Fridge actions ---------- */

  const handleMarkEaten = (id: string) => {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    setState((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.id === id ? { ...i, status: 'eaten', closedOn: todayIso } : i
      ),
    }));
    showToast(`Nice, ${item.name} marked as eaten`);
  };

  const handleEatSome = (id: string) => {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    setState((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.id === id ? { ...i, partial: true } : i)),
      answered: {
        ...prev.answered,
        [todayIso]: [...(prev.answered[todayIso] || []), id],
      },
    }));
    showToast(`Got it. The rest of the ${item.name.toLowerCase()} stays in your fridge`);
  };

  const handleMarkTossed = (id: string) => {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    const updated: GroceryItem = { ...item, status: 'tossed', closedOn: todayIso };
    const cost = wasteOf(updated);
    setState((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.id === id ? updated : i)),
    }));
    showToast(
      `Tossed ${item.partial ? `the rest of the ${item.name.toLowerCase()}` : item.name}: ${formatMoney(cost)} added to waste`
    );
  };

  const handleFinishCheckIn = (
    eatenIds: string[],
    someIds: string[],
    tossedIds: string[],
    restIds: string[]
  ) => {
    let tossedTotal = 0;
    const eatenSet = new Set(eatenIds);
    const someSet = new Set(someIds);
    const tossedSet = new Set(tossedIds);

    setState((prev) => {
      const nextItems = prev.items.map((i) => {
        const nextPartial = i.partial || someSet.has(i.id);
        if (eatenSet.has(i.id)) {
          return { ...i, partial: nextPartial, status: 'eaten' as const, closedOn: todayIso };
        }
        if (tossedSet.has(i.id)) {
          const tossedItem: GroceryItem = {
            ...i,
            partial: nextPartial,
            status: 'tossed',
            closedOn: todayIso,
          };
          tossedTotal += wasteOf(tossedItem);
          return tossedItem;
        }
        if (someSet.has(i.id)) {
          return { ...i, partial: true };
        }
        return i;
      });

      return {
        ...prev,
        items: nextItems,
        answered: {
          ...prev.answered,
          [todayIso]: [...(prev.answered[todayIso] || []), ...restIds],
        },
      };
    });

    const keptSome = someIds.filter((id) => !tossedSet.has(id)).length;
    const parts = [
      eatenIds.length ? `${eatenIds.length} eaten` : '',
      keptSome ? `${keptSome} partly eaten` : '',
      tossedIds.length ? `${tossedIds.length} tossed (${formatMoney(tossedTotal)} wasted)` : '',
    ].filter(Boolean);

    showToast(parts.length ? `Check-in done: ${parts.join(' · ')}` : "Got it. We'll ask again tomorrow.");
  };

  const handleSnoozeItem = (id: string) => {
    setState((prev) => ({
      ...prev,
      snoozed: { [todayIso]: [...(prev.snoozed?.[todayIso] || []), id] },
    }));
  };

  const handleSnoozeAll = (ids: string[]) => {
    setState((prev) => ({
      ...prev,
      snoozed: { [todayIso]: [...(prev.snoozed?.[todayIso] || []), ...ids] },
    }));
  };

  /* ---------- Scan actions ---------- */

  const handlePickFile = (file: File) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      showToast('Please choose a JPG, PNG, or WebP photo');
      return;
    }
    if (scan?.url && !scan.sampleId) URL.revokeObjectURL(scan.url);
    setScan({
      blob: file,
      url: URL.createObjectURL(file),
      sampleId: null,
      phase: 'ready',
      dateToday: false,
    });
  };

  const handlePickSample = async (sample: SampleReceipt) => {
    if (scan?.url && !scan.sampleId) URL.revokeObjectURL(scan.url);
    try {
      const res = await fetch(sample.imgUrl);
      const blob = await res.blob();
      setScan({
        blob,
        url: sample.imgUrl,
        sampleId: sample.id,
        phase: 'ready',
        dateToday: true,
      });
    } catch {
      showToast('Could not load sample receipt image');
    }
  };

  const buildReviewRows = (rawItems: RawReceiptItem[]): ReviewRow[] =>
    rawItems.map((it, k) => {
      const fkId =
        typeof it.foodkeeper_id === 'number' &&
        Number.isInteger(it.foodkeeper_id) &&
        FK[it.foodkeeper_id]
          ? it.foodkeeper_id
          : null;
      let storage: StorageZone = ZONES.includes(it.storage as StorageZone)
        ? (it.storage as StorageZone)
        : bestZone(fkId);
      if (fkId != null && storage !== 'freezer' && !zoneRange(fkId, storage)) {
        storage = bestZone(fkId);
      }
      const conf =
        it.match_confidence === 'high' ||
        it.match_confidence === 'medium' ||
        it.match_confidence === 'low'
          ? it.match_confidence
          : 'medium';

      return {
        k,
        include: Boolean(it.is_food),
        line: String(it.line || '').slice(0, 60),
        name: String(it.name || it.line || '').slice(0, 60),
        price: Number(it.price) || 0,
        reason: it.exclude_reason || null,
        fkId,
        storage,
        conf,
        labelDate: '',
      };
    });

  const handleReadReceipt = async () => {
    if (!scan?.blob) return;
    setScan((prev) => (prev ? { ...prev, phase: 'reading', error: null } : prev));
    try {
      const res = await readReceiptWithAI(scan.blob, state.ai.vision);
      const rows = buildReviewRows(res.items);
      const store = String(res.store || 'Unknown store').slice(0, 60);
      const purchase = /^\d{4}-\d{2}-\d{2}$/.test(res.purchase_date || '')
        ? (res.purchase_date as string)
        : todayIso;
      const accuracy = scan.sampleId ? scoreAgainstKey(scan.sampleId, rows) : null;

      if (accuracy && scan.sampleId) {
        setState((prev) => ({
          ...prev,
          tests: [
            {
              at: new Date().toISOString(),
              receipt: scan.sampleId!,
              model: res.modelUsed,
              provider: res.providerUsed,
              seconds: res.seconds,
              ...accuracy.summary,
            },
            ...prev.tests,
          ].slice(0, 40),
        }));
      }

      setScan((prev) =>
        prev
          ? {
              ...prev,
              phase: 'review',
              store,
              purchase,
              rows,
              model: res.modelUsed,
              provider: res.providerUsed,
              seconds: res.seconds,
              simulated: false,
              accuracy,
              error: null,
            }
          : prev
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong reading the receipt.';
      setScan((prev) => (prev ? { ...prev, phase: 'ready', error: msg } : prev));
    }
  };

  const handleFillFromKey = () => {
    if (!scan?.sampleId) return;
    const sample = SAMPLES.find((s) => s.id === scan.sampleId);
    if (!sample) return;

    const rawItems: RawReceiptItem[] = [
      ...sample.key.food_items.map((f) => ({
        line: f.receipt_line,
        name: f.name,
        price: f.price,
        is_food: true,
        exclude_reason: null,
        foodkeeper_id: fkIndexByName.get(f.foodkeeper.toLowerCase()) ?? null,
        storage: null,
        match_confidence: 'high',
      })),
      ...sample.key.should_be_excluded.map((x) => ({
        line: x.receipt_line,
        name: x.receipt_line,
        price: 0,
        is_food: false,
        exclude_reason: x.why_excluded,
      })),
    ];

    const rows = buildReviewRows(rawItems);
    setScan((prev) =>
      prev
        ? {
            ...prev,
            phase: 'review',
            store: sample.key.store,
            purchase: sample.key.purchase_iso,
            rows,
            model: 'Answer key (simulated)',
            seconds: 0,
            simulated: true,
            accuracy: null,
            error: null,
          }
        : prev
    );
  };

  const handleUpdateReviewRow = (index: number, patch: Partial<ReviewRow>) => {
    setScan((prev) => {
      if (!prev?.rows) return prev;
      const nextRows = prev.rows.map((r, i) => (i === index ? { ...r, ...patch } : r));
      return { ...prev, rows: nextRows };
    });
  };

  const handleConfirmScan = () => {
    if (!scan?.rows) return;
    const purchaseDate = scan.dateToday ? todayIso : scan.purchase || todayIso;
    const included = scan.rows.filter((r) => r.include);
    if (!included.length) {
      showToast('Select at least one food item to add');
      return;
    }

    const added: GroceryItem[] = included.map((r) => {
      const exp = rowExpiry(r, purchaseDate);
      return {
        id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
        name: r.name,
        line: r.line,
        store: scan.store || 'Unknown store',
        price: r.price,
        fkId: r.fkId,
        storage: r.storage,
        bought: purchaseDate,
        expires: exp.date,
        source: exp.source,
        range: exp.range,
        status: 'active',
      };
    });

    const seen = new Set<string>();
    const haulIds = [...added]
      .sort(
        (a, b) =>
          (FACTS[foodLook(b.fkId, b.name).key || ''] ? 1 : 0) -
          (FACTS[foodLook(a.fkId, a.name).key || ''] ? 1 : 0)
      )
      .filter((i) => {
        const look = foodLook(i.fkId, i.name);
        const k = look.key || look.e;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 3)
      .map((i) => i.id);

    if (scan.url && !scan.sampleId) URL.revokeObjectURL(scan.url);

    setState((prev) => ({
      ...prev,
      items: [...prev.items, ...added],
      receipts: [
        ...prev.receipts,
        {
          store: scan.store || 'Unknown store',
          date: purchaseDate,
          count: added.length,
          sample: scan.sampleId,
        },
      ],
      haul: { date: todayIso, ids: haulIds },
      tab: 'fridge',
    }));

    setScan(null);
    showToast(`Added ${added.length} item${added.length === 1 ? '' : 's'} to your fridge`);
  };

  const handleResetScan = () => {
    if (scan?.url && !scan.sampleId) URL.revokeObjectURL(scan.url);
    setScan(null);
  };

  /* ---------- Recipe actions ---------- */

  const handleSuggestRecipes = async (fresh: boolean) => {
    const sorted = [...activeItems].sort(
      (a, b) => diffDays(a.expires, todayIso) - diffDays(b.expires, todayIso)
    );
    if (!sorted.length) {
      showToast('Add groceries first');
      return;
    }

    const toPromptItem = (item: GroceryItem) => ({
      id: state.items.indexOf(item),
      name: item.name,
      daysText: daysText(diffDays(item.expires, todayIso)),
    });

    const soon = sorted.slice(0, 5).map(toPromptItem);
    const rest = sorted.slice(5).map(toPromptItem);

    setRecipes({ loading: true, streamText: '', list: null, error: null });

    try {
      const result = await streamRecipesWithAI(
        {
          provider: state.ai.recipe.provider,
          model: state.ai.recipe.model,
          soon,
          rest,
          diets: state.profile.diets,
          dislikes: state.profile.dislikes,
          fresh,
        },
        (chunk) => {
          setRecipes((prev) => ({
            ...prev,
            streamText: prev.streamText + chunk,
          }));
        }
      );

      setRecipes({
        loading: false,
        streamText: '',
        list: result.recipes,
        model: result.modelUsed,
        provider: result.providerUsed,
        error: null,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong getting recipes.';
      setRecipes({ loading: false, streamText: '', list: null, error: msg });
    }
  };

  const handleCookRecipe = (rec: RecipeSuggestion, allUsed: boolean) => {
    const usedIds = new Set(
      rec.uses
        .map((idx) => state.items[idx])
        .filter((it): it is GroceryItem => Boolean(it && it.status === 'active'))
        .map((it) => it.id)
    );

    setState((prev) => ({
      ...prev,
      items: prev.items.map((it) => {
        if (!usedIds.has(it.id)) return it;
        if (allUsed) return { ...it, status: 'eaten', closedOn: todayIso };
        return { ...it, partial: true };
      }),
      answered: allUsed
        ? prev.answered
        : {
            ...prev.answered,
            [todayIso]: [...(prev.answered[todayIso] || []), ...Array.from(usedIds)],
          },
    }));

    setRecipes((prev) => ({
      ...prev,
      list: prev.list ? prev.list.filter((r) => r !== rec) : null,
    }));

    showToast(
      allUsed
        ? `Enjoy! ${usedIds.size} item${usedIds.size === 1 ? '' : 's'} marked as eaten`
        : 'Enjoy! The leftovers stay in your fridge, marked "some eaten"'
    );
  };

  /* ---------- Settings & AI Model updates ---------- */

  const handleChangeVisionModel = (next: ModelChoice) => {
    setState((prev) => ({ ...prev, ai: { ...prev.ai, vision: next } }));
  };

  const handleChangeRecipeModel = (next: ModelChoice) => {
    setState((prev) => ({ ...prev, ai: { ...prev.ai, recipe: next } }));
  };

  const handleToggleDiet = (diet: string) => {
    setState((prev) => {
      const cur = prev.profile.diets;
      const next = cur.includes(diet) ? cur.filter((x) => x !== diet) : [...cur, diet];
      return { ...prev, profile: { ...prev.profile, diets: next } };
    });
  };

  const handleDeleteAllData = () => {
    const fresh = createBlankState();
    fresh.tab = 'settings';
    fresh.ai = state.ai;
    setState(fresh);
    handleResetScan();
    setRecipes({ loading: false, streamText: '', list: null, error: null });
    showToast('All data deleted');
  };

  const showNudge =
    state.tab !== 'fridge' && urgentItems.length > 0 && state.later !== todayIso;

  const openRouterConnected = Boolean(openRouterAccount?.connected);
  const activeProviderLabel =
    providers.find((p) => p.id === state.ai.vision.provider)?.name || state.ai.vision.provider;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAF9] text-[#111815]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E4E8E6] bg-white/95 backdrop-blur-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand wordmark */}
          <a
            href="#fridge"
            onClick={(e) => {
              e.preventDefault();
              setTab('fridge');
            }}
            className="text-lg font-bold tracking-tight text-[#111815] whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Grocery AI
          </a>

          {/* Zone 2: 5 concise single-line text nav tabs */}
          <nav
            role="tablist"
            aria-label="Primary sections"
            className="flex items-center gap-5 sm:gap-7 overflow-x-auto"
          >
            {NAV_TABS.map((t) => {
              const selected = state.tab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => setTab(t.id)}
                  className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'text-[#166534] font-semibold'
                      : 'text-[#52605A] hover:text-[#111815]'
                  }`}
                >
                  <span>{t.label}</span>
                  {t.id === 'fridge' && activeItems.length > 0 && (
                    <span
                      className={`ml-1.5 font-mono text-xs tabular-nums ${
                        urgentItems.length > 0 ? 'text-[#DC2626] font-semibold' : 'text-[#52605A]'
                      }`}
                    >
                      {activeItems.length}
                    </span>
                  )}
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-0.5 bg-[#166534]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary CTA */}
          <div className="hidden sm:flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setTab('scan')}
              className="px-4 py-2 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Scan Receipt
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Utility Bar (Date / Demo Controls + Active AI Model & OpenRouter Connect) */}
      <div className="border-b border-[#E4E8E6] bg-[#F3F6F4]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#52605A]">Today</span>
            <span className="font-semibold text-[#111815]">{niceDate(todayIso)}</span>
            {state.today && (
              <span className="text-[#B45309] font-medium">· Simulated date</span>
            )}
            {state.demo && (
              <div className="flex items-center gap-1.5 ml-1">
                <button
                  type="button"
                  onClick={() =>
                    setState((prev) => ({ ...prev, today: addDays(todayIso, 1) }))
                  }
                  className="px-2.5 py-1 rounded-md border border-[#D4DBD7] bg-white font-medium text-[#111815] hover:bg-[#EFF3F1] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  +1 day
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setState((prev) => ({ ...prev, today: addDays(todayIso, 3) }));
                    showToast('Skipped ahead 3 days');
                  }}
                  className="px-2.5 py-1 rounded-md border border-[#D4DBD7] bg-white font-medium text-[#111815] hover:bg-[#EFF3F1] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  +3 days
                </button>
                {state.today && (
                  <button
                    type="button"
                    onClick={() => setState((prev) => ({ ...prev, today: null }))}
                    className="px-2 py-1 text-[#52605A] hover:text-[#111815] underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Real date
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-[#52605A]">
            <span>AI:</span>
            <span className="font-mono font-medium text-[#111815] truncate max-w-[230px]">
              {activeProviderLabel} · {state.ai.vision.model}
            </span>
            <span aria-hidden="true">·</span>
            {openRouterConnected ? (
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="font-semibold text-[#15803D] hover:underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                OpenRouter connected
              </button>
            ) : (
              <button
                type="button"
                disabled={openRouterConnecting}
                onClick={handleConnectOpenRouter}
                className="font-semibold text-[#166534] hover:underline underline-offset-2 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {openRouterConnecting ? 'Connecting…' : 'Connect OpenRouter'}
              </button>
            )}
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setTab('settings')}
              className="font-medium text-[#52605A] hover:text-[#111815] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Switch model
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {showNudge && (
          <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-xl animate-food-bounce shrink-0" aria-hidden="true">
                {foodLook(urgentItems[0].fkId, urgentItems[0].name).e}
              </span>
              <span className="font-semibold text-[#991B1B]">
                {urgentItems.length > 1
                  ? `${urgentItems[0].name} and ${urgentItems.length - 1} more need eating in 2 days or less`
                  : `${urgentItems[0].name} needs eating in 2 days or less`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTab('recipes')}
                className="px-3 py-1.5 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cook them
              </button>
              <button
                type="button"
                onClick={() => setTab('fridge')}
                className="px-3 py-1.5 rounded-lg border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:bg-[#F8FAF9] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Check in
              </button>
              <button
                type="button"
                onClick={() => setState((prev) => ({ ...prev, later: todayIso }))}
                className="px-2.5 py-1.5 text-xs font-medium text-[#7F1D1D] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        )}

        {state.tab === 'fridge' && (
          <FridgeView
            state={state}
            todayIso={todayIso}
            onMarkEaten={handleMarkEaten}
            onEatSome={handleEatSome}
            onMarkTossed={handleMarkTossed}
            onFinishCheckIn={handleFinishCheckIn}
            onSnoozeItem={handleSnoozeItem}
            onSnoozeAll={handleSnoozeAll}
            onGoToTab={(t) => setTab(t)}
          />
        )}

        {state.tab === 'scan' && (
          <ScanView
            scan={scan}
            todayIso={todayIso}
            providers={providers}
            openRouterModels={openRouterModels}
            openRouterConnected={openRouterConnected}
            visionModel={state.ai.vision}
            onChangeVisionModel={handleChangeVisionModel}
            onConnectOpenRouter={handleConnectOpenRouter}
            onOpenSettings={() => setTab('settings')}
            onPickFile={handlePickFile}
            onPickSample={handlePickSample}
            onToggleDateToday={(checked) =>
              setScan((prev) => (prev ? { ...prev, dateToday: checked } : prev))
            }
            onReadReceipt={handleReadReceipt}
            onFillFromKey={handleFillFromKey}
            onUpdateRow={handleUpdateReviewRow}
            onConfirmScan={handleConfirmScan}
            onResetScan={handleResetScan}
          />
        )}

        {state.tab === 'recipes' && (
          <RecipesView
            state={state}
            todayIso={todayIso}
            providers={providers}
            openRouterModels={openRouterModels}
            openRouterConnected={openRouterConnected}
            recipeModel={state.ai.recipe}
            recipes={recipes}
            onChangeRecipeModel={handleChangeRecipeModel}
            onConnectOpenRouter={handleConnectOpenRouter}
            onOpenSettings={() => setTab('settings')}
            onSuggestRecipes={handleSuggestRecipes}
            onCookRecipe={handleCookRecipe}
            onGoToScan={() => setTab('scan')}
          />
        )}

        {state.tab === 'waste' && <WasteView state={state} todayIso={todayIso} />}

        {state.tab === 'settings' && (
          <SettingsView
            state={state}
            providers={providers}
            openRouterAccount={openRouterAccount}
            openRouterModels={openRouterModels}
            openRouterConnecting={openRouterConnecting}
            popupBlockedUrl={popupBlockedUrl}
            onConnectOpenRouter={handleConnectOpenRouter}
            onDisconnectOpenRouter={handleDisconnectOpenRouter}
            onChangeVisionModel={handleChangeVisionModel}
            onChangeRecipeModel={handleChangeRecipeModel}
            onToggleDiet={handleToggleDiet}
            onChangeDislikes={(dislikes) =>
              setState((prev) => ({ ...prev, profile: { ...prev.profile, dislikes } }))
            }
            onClearTests={() => setState((prev) => ({ ...prev, tests: [] }))}
            onToggleDemo={(enabled) => {
              setState((prev) => ({
                ...prev,
                demo: enabled,
                today: enabled ? prev.today : null,
              }));
              showToast(enabled ? 'Demo mode on' : "Demo mode off: back to today's date");
            }}
            onDeleteAllData={handleDeleteAllData}
          />
        )}
      </main>

      {/* Accessible toast notification */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-[#111815] text-white px-4 py-2.5 text-xs font-medium shadow-lg max-w-[calc(100vw-32px)]"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
