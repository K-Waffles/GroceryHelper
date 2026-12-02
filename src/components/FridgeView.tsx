import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { buildFunPool, factFor, foodLook } from '../lib/foodFacts';
import {
  daysText,
  diffDays,
  formatMoney,
  rangeText,
  stageOf,
  toneOf,
} from '../lib/foodkeeper';
import type { AppState, GroceryItem, StorageZone } from '../types';

interface FridgeViewProps {
  state: AppState;
  todayIso: string;
  onMarkEaten: (id: string) => void;
  onEatSome: (id: string) => void;
  onMarkTossed: (id: string) => void;
  onFinishCheckIn: (eatenIds: string[], someIds: string[], tossedIds: string[], restIds: string[]) => void;
  onSnoozeItem: (id: string) => void;
  onSnoozeAll: (ids: string[]) => void;
  onGoToTab: (tab: 'scan' | 'recipes') => void;
}

export function FridgeView({
  state,
  todayIso,
  onMarkEaten,
  onEatSome,
  onMarkTossed,
  onFinishCheckIn,
  onSnoozeItem,
  onSnoozeAll,
  onGoToTab,
}: FridgeViewProps) {
  const [zoneFilter, setZoneFilter] = useState<'all' | StorageZone>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openFactId, setOpenFactId] = useState<string | null>(null);
  const [factTurns, setFactTurns] = useState<Record<string, number>>({});
  const [askEatenId, setAskEatenId] = useState<string | null>(null);

  // Daily check-in state
  const [ciStep, setCiStep] = useState<1 | 2>(1);
  const [ciDate, setCiDate] = useState(todayIso);
  const [ciEaten, setCiEaten] = useState<Set<string>>(() => new Set());
  const [ciSome, setCiSome] = useState<Set<string>>(() => new Set());
  const [ciTossed, setCiTossed] = useState<Set<string>>(() => new Set());

  // Reset check-in when date changes
  useEffect(() => {
    if (ciDate !== todayIso) {
      setCiDate(todayIso);
      setCiStep(1);
      setCiEaten(new Set());
      setCiSome(new Set());
      setCiTossed(new Set());
    }
  }, [ciDate, todayIso]);

  // Fun fact carousel
  const [factIdx, setFactIdx] = useState(0);
  const [factPaused, setFactPaused] = useState(false);

  const activeItems = useMemo(
    () =>
      state.items
        .filter((i) => i.status === 'active')
        .sort((a, b) => diffDays(a.expires, todayIso) - diffDays(b.expires, todayIso)),
    [state.items, todayIso]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((i) => {
      if (zoneFilter !== 'all' && i.storage !== zoneFilter) return false;
      if (q && !i.name.toLowerCase().includes(q) && !i.store.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeItems, zoneFilter, searchQuery]);

  const snoozedToday = state.snoozed?.[todayIso] || [];
  const comingUp = useMemo(
    () =>
      activeItems.filter(
        (i) => stageOf(diffDays(i.expires, todayIso)) === 'expiring' && !snoozedToday.includes(i.id)
      ),
    [activeItems, todayIso, snoozedToday]
  );

  const answeredToday = state.answered?.[todayIso] || [];
  const checkInDue = useMemo(
    () =>
      activeItems.filter(
        (i) => diffDays(i.expires, todayIso) <= 2 && !answeredToday.includes(i.id)
      ),
    [activeItems, todayIso, answeredToday]
  );

  const funPool = useMemo(
    () => buildFunPool(activeItems, todayIso, state.haul),
    [activeItems, todayIso, state.haul]
  );

  useEffect(() => {
    if (factPaused || funPool.length <= 1) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setFactIdx((prev) => (prev + 1) % funPool.length);
      }
    }, 9000);
    return () => window.clearInterval(timer);
  }, [factPaused, funPool.length]);

  const safeFactIdx = funPool.length ? ((factIdx % funPool.length) + funPool.length) % funPool.length : 0;
  const currentFact = funPool[safeFactIdx];

  const urgentCount = activeItems.filter((i) => diffDays(i.expires, todayIso) <= 2).length;
  const totalValue = activeItems.reduce((sum, i) => sum + i.price, 0);

  const toggleFact = (id: string) => {
    if (openFactId === id) {
      setOpenFactId(null);
    } else {
      setOpenFactId(id);
      setFactTurns((prev) => ({ ...prev, [id]: (prev[id] ?? -1) + 1 }));
    }
  };

  const toggleCheckInPick = (id: string) => {
    if (ciStep === 1) {
      setCiEaten((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
          setCiSome((s) => {
            const ns = new Set(s);
            ns.delete(id);
            return ns;
          });
        } else {
          next.add(id);
        }
        return next;
      });
    } else {
      setCiTossed((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    }
  };

  const handleCompleteCheckIn = () => {
    const ateAll = (item: GroceryItem) => ciEaten.has(item.id) && !ciSome.has(item.id);
    const eatenIds = checkInDue.filter(ateAll).map((i) => i.id);
    const someIds = checkInDue
      .filter((i) => ciEaten.has(i.id) && ciSome.has(i.id))
      .map((i) => i.id);
    const tossedIds = checkInDue
      .filter((i) => ciTossed.has(i.id) && !ateAll(i))
      .map((i) => i.id);
    const restIds = checkInDue
      .filter((i) => !eatenIds.includes(i.id) && !tossedIds.includes(i.id))
      .map((i) => i.id);

    onFinishCheckIn(eatenIds, someIds, tossedIds, restIds);
    setCiStep(1);
    setCiEaten(new Set());
    setCiSome(new Set());
    setCiTossed(new Set());
  };

  if (activeItems.length === 0) {
    return (
      <section className="rounded-xl border border-[#E4E8E6] bg-white px-8 py-14 text-center max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold tracking-tight text-[#111815]">
          Your fridge is empty
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-[#52605A] max-w-md mx-auto">
          Snap a grocery receipt and Grocery AI builds your “eat this first” list using USDA
          FoodKeeper storage times — powered by whichever AI model you choose.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onGoToTab('scan')}
            className="px-5 py-2.5 rounded-lg bg-[#166534] text-white text-sm font-semibold hover:bg-[#14532D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Scan a receipt
          </button>
        </div>
      </section>
    );
  }

  const checkInPool =
    ciStep === 2
      ? checkInDue.filter((i) => !(ciEaten.has(i.id) && !ciSome.has(i.id)))
      : checkInDue;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
      {/* Primary column: Eat this first */}
      <section
        id="eatfirst"
        className="rounded-xl border border-[#E4E8E6] bg-white overflow-hidden"
      >
        <div className="px-6 py-5 border-b border-[#E4E8E6]">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#111815]">
                Eat this first
              </h1>
              <p className="mt-1 text-xs text-[#52605A]">
                Sorted by days left using the shorter end of USDA FoodKeeper ranges. Tap any food
                icon for a fun fact.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs font-medium tabular-nums">
              <span className={urgentCount > 0 ? 'text-[#DC2626] font-semibold' : 'text-[#15803D] font-semibold'}>
                {urgentCount > 0 ? `${urgentCount} need attention` : 'All fresh'}
              </span>
              <span className="text-[#94A39D]" aria-hidden="true">·</span>
              <span className="text-[#52605A] font-mono">{activeItems.length} items</span>
              <span className="text-[#94A39D]" aria-hidden="true">·</span>
              <span className="text-[#111815] font-mono font-semibold">{formatMoney(totalValue)}</span>
            </div>
          </div>

          {/* Filter bar & search */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter by storage zone"
              className="inline-flex items-center p-1 rounded-lg bg-[#F1F5F3] gap-0.5"
            >
              {(['all', 'fridge', 'pantry', 'freezer'] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoneFilter(z)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    zoneFilter === z
                      ? 'bg-white text-[#111815] shadow-xs'
                      : 'text-[#52605A] hover:text-[#111815]'
                  }`}
                >
                  {z === 'all' ? 'All' : z[0].toUpperCase() + z.slice(1)}
                </button>
              ))}
            </div>

            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search
                className="w-3.5 h-3.5 text-[#75847D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search items or store…"
                aria-label="Search fridge items"
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-[#D4DBD7] bg-white text-xs text-[#111815] placeholder:text-[#75847D] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
              />
            </div>
          </div>
        </div>

        {/* Item ledger */}
        <div className="divide-y divide-[#ECEFED]">
          {filteredItems.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-[#52605A]">
              No items match that filter.
            </div>
          ) : (
            filteredItems.map((item) => {
              const d = diffDays(item.expires, todayIso);
              const tone = toneOf(d);
              const st = stageOf(d);
              const look = foodLook(item.fkId, item.name);
              const factOpen = openFactId === item.id;
              const asking = askEatenId === item.id;

              const toneTextClass =
                tone === 'red'
                  ? 'text-[#DC2626] font-semibold'
                  : tone === 'amber'
                    ? 'text-[#B45309] font-semibold'
                    : 'text-[#15803D] font-medium';

              const animClass =
                st === 'urgent'
                  ? 'animate-food-bounce'
                  : st === 'expiring'
                    ? 'animate-food-wiggle'
                    : '';

              return (
                <div
                  key={item.id}
                  className="px-6 py-3.5 hover:bg-[#FAFDFB] transition-colors"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleFact(item.id)}
                        aria-label={`Fun fact about ${item.name}`}
                        aria-expanded={factOpen}
                        title="Tap for a fun fact"
                        className="mt-0.5 w-9 h-9 rounded-lg flex items-center justify-center text-xl hover:bg-[#EFF3F1] transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#166534]"
                      >
                        <span className={animClass} aria-hidden="true">
                          {look.e}
                        </span>
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-semibold text-[#111815]">
                            {item.name}
                          </span>
                          {item.partial && (
                            <span className="text-xs font-medium text-[#166534]">
                              · some eaten
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#52605A]">
                          <span className={`${toneTextClass} tabular-nums`}>
                            {daysText(d)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">{item.storage}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-[#33413B]">
                            {formatMoney(item.price)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {item.source === 'usda'
                              ? `USDA: ${rangeText(item.range)}`
                              : item.source === 'label'
                                ? 'date from package'
                                : 'suggested date, check package'}
                          </span>
                        </div>

                        {factOpen && (
                          <p className="mt-2 rounded-lg bg-[#F4F7F5] px-3 py-2 text-xs leading-relaxed text-[#33413B]">
                            <strong className="font-semibold text-[#111815]">Fun fact: </strong>
                            {factFor(item, factTurns[item.id] ?? 0)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        aria-label={`Mark ${item.name} eaten`}
                        aria-expanded={asking}
                        onClick={() => setAskEatenId(asking ? null : item.id)}
                        className="px-3 py-1.5 rounded-lg border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:bg-[#F1F5F3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Eaten
                      </button>
                      <button
                        type="button"
                        aria-label={`Mark ${item.partial ? 'the rest of ' : ''}${item.name} tossed`}
                        onClick={() => {
                          setAskEatenId(null);
                          onMarkTossed(item.id);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#E4E8E6] bg-white text-xs font-medium text-[#52605A] hover:border-[#FCA5A5] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Tossed
                      </button>
                    </div>
                  </div>

                  {asking && (
                    <div className="mt-3 ml-12 flex flex-wrap items-center gap-2 rounded-lg border border-[#DCE4DF] bg-[#F8FAF9] px-3.5 py-2.5">
                      <span className="text-xs font-semibold text-[#111815] mr-1">
                        Did you eat it all?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAskEatenId(null);
                          onMarkEaten(item.id);
                        }}
                        className="px-3 py-1.5 rounded-md bg-[#166534] text-white text-xs font-medium hover:bg-[#14532D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Yes, all of it
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAskEatenId(null);
                          onEatSome(item.id);
                        }}
                        className="px-3 py-1.5 rounded-md border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:bg-[#F1F5F3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        No, some is left
                      </button>
                      <button
                        type="button"
                        onClick={() => setAskEatenId(null)}
                        className="px-2.5 py-1.5 text-xs font-medium text-[#52605A] hover:text-[#111815] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#E4E8E6] bg-[#FAFDFB] flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onGoToTab('recipes')}
            className="px-4 py-2 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cook with what expires first
          </button>
          <button
            type="button"
            onClick={() => onGoToTab('scan')}
            className="px-4 py-2 rounded-lg border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:bg-[#F1F5F3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Add another receipt
          </button>
        </div>
      </section>

      {/* Right utility rail: Daily check-in, Coming up, Fun fact */}
      <aside className="space-y-5">
        {checkInDue.length > 0 && (
          <section
            id="checkin"
            className="rounded-xl border border-[#FCA5A5] bg-white p-5"
          >
            <div className="text-xs font-medium text-[#DC2626]">
              Daily check-in · Step {ciStep} of 2
            </div>
            <h2 className="mt-1 text-lg font-bold text-[#111815]">
              {ciStep === 1 ? 'What did you eat?' : 'What did you toss?'}
            </h2>
            <p className="mt-1 text-xs text-[#52605A]">
              {ciStep === 1
                ? 'Tap items within 2 days of their date that you ate.'
                : 'Tap anything you threw away. Untapped items stay in your fridge.'}
            </p>

            {checkInPool.length > 0 ? (
              <div className="mt-4 space-y-2">
                {checkInPool.map((item) => {
                  const picked = ciStep === 2 ? ciTossed.has(item.id) : ciEaten.has(item.id);
                  const isSome = ciSome.has(item.id);
                  const leftover = item.partial || isSome;
                  const look = foodLook(item.fkId, item.name);

                  return (
                    <div key={item.id} className="space-y-1.5">
                      <button
                        type="button"
                        aria-pressed={picked}
                        onClick={() => toggleCheckInPick(item.id)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-left text-sm transition-colors cursor-pointer ${
                          picked
                            ? ciStep === 2
                              ? 'border-[#DC2626] bg-[#FEF2F2] text-[#991B1B] font-semibold'
                              : 'border-[#166534] bg-[#F0FDF4] text-[#14532D] font-semibold'
                            : 'border-[#E4E8E6] bg-white text-[#111815] hover:bg-[#F8FAF9]'
                        }`}
                      >
                        <span className="text-lg shrink-0" aria-hidden="true">
                          {look.e}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {item.name}
                          {(ciStep === 2 ? leftover : item.partial) && (
                            <span className="block text-[11px] font-normal text-[#52605A]">
                              {ciStep === 2 ? 'the rest of it' : 'some eaten already'}
                            </span>
                          )}
                        </span>
                      </button>

                      {ciStep === 1 && picked && (
                        <div
                          role="group"
                          aria-label={`Did you eat all the ${item.name.toLowerCase()}?`}
                          className="flex items-center gap-1.5 pl-9"
                        >
                          <button
                            type="button"
                            aria-pressed={!isSome}
                            onClick={() =>
                              setCiSome((prev) => {
                                const next = new Set(prev);
                                next.delete(item.id);
                                return next;
                              })
                            }
                            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                              !isSome
                                ? 'bg-[#166534] border-[#166534] text-white'
                                : 'bg-white border-[#D4DBD7] text-[#52605A]'
                            }`}
                          >
                            All of it
                          </button>
                          <button
                            type="button"
                            aria-pressed={isSome}
                            onClick={() =>
                              setCiSome((prev) => {
                                const next = new Set(prev);
                                next.add(item.id);
                                return next;
                              })
                            }
                            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                              isSome
                                ? 'bg-[#166534] border-[#166534] text-white'
                                : 'bg-white border-[#D4DBD7] text-[#52605A]'
                            }`}
                          >
                            Some left
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-4 text-sm text-[#15803D] font-medium">
                You ate all of it. Nice!
              </p>
            )}

            <div className="mt-4 flex items-center gap-2">
              {ciStep === 2 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setCiStep(1)}
                    className="px-3.5 py-2 rounded-lg border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:bg-[#F1F5F3] cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleCompleteCheckIn}
                    className="px-4 py-2 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] cursor-pointer"
                  >
                    Done
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setCiStep(2)}
                  className="px-4 py-2 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] cursor-pointer"
                >
                  Next
                </button>
              )}
            </div>
          </section>
        )}

        {comingUp.length > 0 && (
          <section className="rounded-xl border border-[#FCD34D] bg-white p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-base font-bold text-[#111815]">Coming up</h2>
              <span className="text-xs font-semibold text-[#B45309] tabular-nums">
                {comingUp.length} expiring in 3–5d
              </span>
            </div>
            <p className="mt-1 text-xs text-[#52605A]">
              Plan a meal around these before they turn.
            </p>
            <ul className="mt-3 divide-y divide-[#F1F3F2]">
              {comingUp.map((item) => {
                const look = foodLook(item.fkId, item.name);
                return (
                  <li
                    key={item.id}
                    className="py-2 flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="animate-food-wiggle shrink-0" aria-hidden="true">
                        {look.e}
                      </span>
                      <span className="truncate font-medium text-[#111815]">{item.name}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono font-semibold text-[#B45309] tabular-nums">
                        {diffDays(item.expires, todayIso)}d
                      </span>
                      <button
                        type="button"
                        onClick={() => onSnoozeItem(item.id)}
                        aria-label={`Dismiss ${item.name} reminder for today`}
                        className="p-1 text-[#75847D] hover:text-[#111815] rounded cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onGoToTab('recipes')}
                className="px-3.5 py-1.5 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] cursor-pointer"
              >
                Plan a meal
              </button>
              <button
                type="button"
                onClick={() => onSnoozeAll(comingUp.map((i) => i.id))}
                className="px-3 py-1.5 text-xs font-medium text-[#52605A] hover:text-[#111815] cursor-pointer"
              >
                Dismiss all for today
              </button>
            </div>
          </section>
        )}

        {currentFact && (
          <section
            role="region"
            aria-label="Fun fact"
            onMouseEnter={() => setFactPaused(true)}
            onMouseLeave={() => setFactPaused(false)}
            onFocus={() => setFactPaused(true)}
            onBlur={() => setFactPaused(false)}
            className="rounded-xl border border-[#E4E8E6] bg-white p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#111815]">Fun fact</h2>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-mono text-[#52605A] tabular-nums mr-1">
                  {safeFactIdx + 1} / {funPool.length}
                </span>
                <button
                  type="button"
                  aria-label="Previous fact"
                  onClick={() => setFactIdx((prev) => prev - 1)}
                  className="p-1.5 rounded-md border border-[#E4E8E6] text-[#52605A] hover:text-[#111815] hover:bg-[#F1F5F3] cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Next fact"
                  onClick={() => setFactIdx((prev) => prev + 1)}
                  className="p-1.5 rounded-md border border-[#E4E8E6] text-[#52605A] hover:text-[#111815] hover:bg-[#F1F5F3] cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="mt-3 flex items-start gap-3">
              <span className="text-2xl leading-none shrink-0 mt-0.5" aria-hidden="true">
                {foodLook(currentFact.item.fkId, currentFact.item.name).e}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#111815]">
                  {currentFact.item.name}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#52605A]">
                  {currentFact.text}
                </p>
              </div>
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}
