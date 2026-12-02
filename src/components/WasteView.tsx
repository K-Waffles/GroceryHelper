import { foodLook } from '../lib/foodFacts';
import { FK, diffDays, formatMoney, niceDate, wasteOf } from '../lib/foodkeeper';
import type { AppState } from '../types';

interface WasteViewProps {
  state: AppState;
  todayIso: string;
}

export function WasteView({ state, todayIso }: WasteViewProps) {
  const closed = state.items.filter(
    (i) => i.status !== 'active' && i.closedOn && diffDays(todayIso, i.closedOn) < 30
  );
  const tossed = closed.filter((i) => i.status === 'tossed');
  const eaten = closed.filter((i) => i.status === 'eaten');

  const tossedVal = tossed.reduce((sum, i) => sum + wasteOf(i), 0);
  const eatenVal = closed.reduce((sum, i) => sum + i.price - wasteOf(i), 0);
  const partlyCount = tossed.filter((i) => i.partial).length;

  const byCat: Record<string, number> = {};
  for (const item of tossed) {
    const cat =
      item.fkId != null && FK[item.fkId]
        ? FK[item.fkId][1].split(' / ').pop() || 'Other'
        : 'Other';
    byCat[cat] = (byCat[cat] || 0) + wasteOf(item);
  }

  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const maxCat = cats[0]?.[1] || 1;
  const topCat = cats[0]?.[0];

  const tip = !tossed.length
    ? 'Nothing tossed lately. Keep using the daily check-in so your 30-day total stays accurate.'
    : topCat && /fruit|vegetable/i.test(topCat)
      ? `Most of your waste is ${topCat.toLowerCase()}. Try buying smaller amounts more often, or freeze what you won’t use in time.`
      : topCat
        ? `Your biggest waste category is ${topCat.toLowerCase()}. Plan one meal around it right after shopping.`
        : '';

  const pctEaten =
    eatenVal + tossedVal > 0
      ? `${Math.round((100 * eatenVal) / (eatenVal + tossedVal))}%`
      : '–';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
        <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-5">
          <div>
            <h1 className="text-sm font-semibold text-[#52605A]">
              Money wasted · last 30 days
            </h1>
            <div
              className={`mt-2 text-5xl font-bold font-mono tabular-nums tracking-tight ${
                tossed.length ? 'text-[#DC2626]' : 'text-[#111815]'
              }`}
            >
              {formatMoney(tossedVal)}
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-[#52605A]">
              {tossed.length ? (
                <>
                  You threw away {tossed.length} item{tossed.length === 1 ? '' : 's'} in the last 30
                  days, valued at what you paid on your receipts.
                  {partlyCount > 0 &&
                    ` ${partlyCount === 1 ? 'One was' : `${partlyCount} were`} partly eaten first, so ${
                      partlyCount === 1 ? 'it counts' : 'they count'
                    } as about half.`}
                </>
              ) : (
                'No food tossed in the last 30 days.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#ECEFED]">
            <div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#15803D]">
                {formatMoney(eatenVal)}
              </div>
              <div className="mt-0.5 text-xs text-[#52605A]">
                eaten ({eaten.length} item{eaten.length === 1 ? '' : 's'}
                {partlyCount > 0 ? ` + ${partlyCount} partly` : ''})
              </div>
            </div>
            <div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#111815]">
                {pctEaten}
              </div>
              <div className="mt-0.5 text-xs text-[#52605A]">
                of your finished food was eaten, by value
              </div>
            </div>
          </div>

          {tip && (
            <div className="rounded-lg border border-[#D4DBD7] bg-[#F8FAF9] px-4 py-3 text-xs leading-relaxed text-[#33413B]">
              {tip}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#E4E8E6] bg-white p-6">
          <h2 className="text-base font-bold text-[#111815]">Where the money went</h2>
          {cats.length > 0 ? (
            <div className="mt-4 space-y-3">
              {cats.map(([category, amount]) => (
                <div
                  key={category}
                  className="grid grid-cols-[120px_minmax(0,1fr)_64px] items-center gap-3 text-xs"
                >
                  <span className="truncate font-medium text-[#33413B]">{category}</span>
                  <div className="h-2.5 rounded-full bg-[#F1F5F3] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#DC2626]"
                      style={{ width: `${Math.max(6, (100 * amount) / maxCat)}%` }}
                    />
                  </div>
                  <span className="text-right font-mono tabular-nums font-medium text-[#111815]">
                    {formatMoney(amount)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs text-[#52605A]">
              Category totals appear here whenever an item is marked as tossed.
            </p>
          )}
        </section>
      </div>

      {tossed.length > 0 && (
        <section className="rounded-xl border border-[#E4E8E6] bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E4E8E6]">
            <h2 className="text-base font-bold text-[#111815]">Tossed items</h2>
          </div>
          <div className="divide-y divide-[#ECEFED]">
            {tossed.map((item) => (
              <div
                key={item.id}
                className="px-6 py-3.5 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-xl shrink-0" aria-hidden="true">
                    {foodLook(item.fkId, item.name).e}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#111815] truncate">
                      {item.name}
                    </div>
                    <div className="text-xs text-[#52605A]">
                      {item.store} · tossed {item.closedOn ? niceDate(item.closedOn) : ''}
                      {item.partial ? ' · some eaten first' : ''}
                    </div>
                  </div>
                </div>
                <span className="font-mono text-sm font-semibold tabular-nums text-[#DC2626] shrink-0">
                  {formatMoney(wasteOf(item))}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
