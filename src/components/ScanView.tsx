import { useRef } from 'react';
import { Upload, Loader2, RotateCcw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { foodLook } from '../lib/foodFacts';
import {
  FK,
  SAMPLES,
  SUGGEST_DAYS,
  ZONES,
  bestZone,
  niceDate,
  rangeText,
  rowExpiry,
} from '../lib/foodkeeper';
import type {
  ModelChoice,
  ProviderInfo,
  ProviderModelOption,
  ReviewRow,
  SampleReceipt,
  ScanSession,
  StorageZone,
} from '../types';
import { ModelPickerInline } from './ModelPickerInline';

interface ScanViewProps {
  scan: ScanSession | null;
  todayIso: string;
  providers: ProviderInfo[];
  openRouterModels: ProviderModelOption[];
  openRouterConnected: boolean;
  visionModel: ModelChoice;
  onChangeVisionModel: (next: ModelChoice) => void;
  onConnectOpenRouter: () => void;
  onOpenSettings: () => void;
  onPickFile: (file: File) => void;
  onPickSample: (sample: SampleReceipt) => void;
  onToggleDateToday: (checked: boolean) => void;
  onReadReceipt: () => void;
  onFillFromKey: () => void;
  onUpdateRow: (index: number, patch: Partial<ReviewRow>) => void;
  onConfirmScan: () => void;
  onResetScan: () => void;
}

export function ScanView({
  scan,
  todayIso,
  providers,
  openRouterModels,
  openRouterConnected,
  visionModel,
  onChangeVisionModel,
  onConnectOpenRouter,
  onOpenSettings,
  onPickFile,
  onPickSample,
  onToggleDateToday,
  onReadReceipt,
  onFillFromKey,
  onUpdateRow,
  onConfirmScan,
  onResetScan,
}: ScanViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedProvider = providers.find((p) => p.id === visionModel.provider);
  const aiReady = Boolean(selectedProvider?.configured);

  if (scan && scan.phase === 'review' && scan.rows) {
    const purchaseDate = scan.dateToday ? todayIso : scan.purchase || todayIso;
    const includedCount = scan.rows.filter((r) => r.include).length;
    const acc = scan.accuracy;

    return (
      <div className="space-y-6">
        {acc && (
          <section className="rounded-xl border border-[#E4E8E6] bg-white p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-bold text-[#111815]">
                Golden-set test · Sample {scan.sampleId}
              </h2>
              <span className="text-xs font-mono text-[#52605A]">
                {scan.model} · logged in Settings › Test log
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border border-[#ECEFED] bg-[#F8FAF9] p-3.5">
                <div className="text-xl font-bold font-mono tabular-nums text-[#111815]">
                  {acc.found}/{acc.n}
                </div>
                <div className="mt-0.5 text-xs text-[#52605A]">Food items found</div>
              </div>
              <div className="rounded-lg border border-[#ECEFED] bg-[#F8FAF9] p-3.5">
                <div className="text-xl font-bold font-mono tabular-nums text-[#111815]">
                  {acc.matched}/{acc.n}
                </div>
                <div className="mt-0.5 text-xs text-[#52605A]">Correct USDA match</div>
              </div>
              <div className="rounded-lg border border-[#ECEFED] bg-[#F8FAF9] p-3.5">
                <div className="text-xl font-bold font-mono tabular-nums text-[#111815]">
                  {acc.falseAdds.length}
                </div>
                <div className="mt-0.5 text-xs text-[#52605A]">Wrong items added</div>
              </div>
              <div className="rounded-lg border border-[#ECEFED] bg-[#F8FAF9] p-3.5">
                <div className="text-xl font-bold font-mono tabular-nums text-[#111815]">
                  {scan.seconds}s
                </div>
                <div className="mt-0.5 text-xs text-[#52605A]">Time to read</div>
              </div>
            </div>

            {acc.misses.length || acc.wrongMatch.length || acc.falseAdds.length ? (
              <details open className="mt-4 text-xs text-[#33413B]">
                <summary className="cursor-pointer font-medium text-[#52605A] hover:text-[#111815]">
                  What the AI got wrong
                </summary>
                <ul className="mt-2 list-disc pl-5 space-y-1">
                  {acc.misses.map((m, idx) => (
                    <li key={`m-${idx}`}>Missed: {m}</li>
                  ))}
                  {acc.wrongMatch.map((m, idx) => (
                    <li key={`w-${idx}`}>Match: {m}</li>
                  ))}
                  {acc.falseAdds.map((m, idx) => (
                    <li key={`f-${idx}`}>Should not be added: {m}</li>
                  ))}
                </ul>
              </details>
            ) : (
              <p className="mt-3 text-xs font-medium text-[#15803D] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                Perfect read on this receipt.
              </p>
            )}
          </section>
        )}

        <section className="rounded-xl border border-[#E4E8E6] bg-white overflow-hidden">
          <div className="px-6 py-5 border-b border-[#E4E8E6] flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#111815]">Check the list</h1>
              <p className="mt-1 text-xs text-[#52605A]">
                Nothing is saved until you confirm. Fix names, untick non-food items, and verify
                USDA matches.
              </p>
            </div>
            <div className="text-xs text-[#52605A] font-medium">
              <span className="font-semibold text-[#111815]">{scan.store}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>
                {scan.dateToday
                  ? `purchase date set to today (${niceDate(todayIso)})`
                  : `bought ${niceDate(purchaseDate)}`}
              </span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono text-[#166534]">
                {scan.simulated ? 'Answer key (simulated)' : scan.model}
              </span>
            </div>
          </div>

          <div className="divide-y divide-[#ECEFED]">
            {scan.rows.map((row, index) => {
              const exp = row.include ? rowExpiry(row, purchaseDate) : null;
              const warn = row.include && (row.conf === 'low' || row.fkId == null);
              const look = foodLook(row.fkId, row.name);

              return (
                <div
                  key={row.k}
                  className={`px-6 py-4 transition-colors ${
                    !row.include
                      ? 'bg-[#F8FAF9] opacity-60'
                      : warn
                        ? 'bg-[#FFFDF5]'
                        : 'bg-white'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <input
                      type="checkbox"
                      checked={row.include}
                      aria-label={`Include ${row.name}`}
                      onChange={(e) => onUpdateRow(index, { include: e.target.checked })}
                      className="mt-1.5 w-4 h-4 accent-[#166534] rounded cursor-pointer shrink-0"
                    />

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="text-[11px] font-mono text-[#52605A]">
                        Receipt: {row.line}
                        {!row.include && row.reason ? ` · skipped (${row.reason})` : ''}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)_110px] gap-2.5 items-center">
                        <span className="text-xl leading-none" aria-hidden="true">
                          {look.e}
                        </span>
                        <input
                          type="text"
                          value={row.name}
                          aria-label="Item name"
                          onChange={(e) => onUpdateRow(index, { name: e.target.value })}
                          className="h-9 rounded-lg border border-[#D4DBD7] bg-white px-3 text-sm font-medium text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
                        />
                        <input
                          type="number"
                          step="0.01"
                          value={Number.isFinite(row.price) ? row.price : 0}
                          aria-label="Price paid"
                          onChange={(e) =>
                            onUpdateRow(index, { price: Number(e.target.value) || 0 })
                          }
                          className="h-9 rounded-lg border border-[#D4DBD7] bg-white px-3 text-sm font-mono tabular-nums text-right text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
                        />
                      </div>

                      {row.include && (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_140px] gap-2.5">
                            <select
                              aria-label="USDA FoodKeeper match"
                              value={row.fkId == null ? '' : String(row.fkId)}
                              onChange={(e) => {
                                const nextFk =
                                  e.target.value === '' ? null : Number(e.target.value);
                                onUpdateRow(index, {
                                  fkId: nextFk,
                                  storage: bestZone(nextFk),
                                  conf: 'high',
                                });
                              }}
                              className={`h-9 rounded-lg border bg-white px-2.5 text-xs text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534] ${
                                warn ? 'border-[#D97706]' : 'border-[#D4DBD7]'
                              }`}
                            >
                              <option value="">— No USDA match —</option>
                              {FK.map((x, idx) => (
                                <option key={idx} value={String(idx)}>
                                  {x[0]} ({x[1]})
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label="Storage location"
                              value={row.storage}
                              onChange={(e) =>
                                onUpdateRow(index, { storage: e.target.value as StorageZone })
                              }
                              className="h-9 rounded-lg border border-[#D4DBD7] bg-white px-2.5 text-xs font-medium text-[#111815] capitalize focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
                            >
                              {ZONES.map((z) => (
                                <option key={z} value={z}>
                                  {z[0].toUpperCase() + z.slice(1)}
                                </option>
                              ))}
                            </select>
                          </div>

                          {exp && exp.source === 'usda' ? (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#52605A]">
                              <span>
                                USDA: {rangeText(exp.range)} in the {row.storage} → use by{' '}
                                <strong className="font-semibold text-[#111815]">
                                  {niceDate(exp.date)}
                                </strong>
                              </span>
                              {warn && (
                                <span className="text-[#B45309] font-medium">
                                  · check this match
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => onUpdateRow(index, { labelDate: exp.date })}
                                className="text-xs font-medium text-[#166534] hover:underline underline-offset-2 cursor-pointer"
                              >
                                Use package date instead
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#52605A]">
                              <span>
                                {exp?.source === 'suggested'
                                  ? `No USDA time for this food (${SUGGEST_DAYS} days suggested). Check package date:`
                                  : 'Date from package:'}
                              </span>
                              <input
                                type="date"
                                value={exp?.date || ''}
                                aria-label={`Package date for ${row.name}`}
                                onChange={(e) =>
                                  onUpdateRow(index, { labelDate: e.target.value })
                                }
                                className={`h-8 rounded-md border px-2 text-xs font-mono text-[#111815] bg-white ${
                                  exp?.source === 'suggested'
                                    ? 'border-[#D97706] bg-[#FFFBEB]'
                                    : 'border-[#D4DBD7]'
                                }`}
                              />
                              {row.labelDate && row.fkId != null && (
                                <button
                                  type="button"
                                  onClick={() => onUpdateRow(index, { labelDate: '' })}
                                  className="text-xs text-[#52605A] hover:text-[#111815] underline underline-offset-2 cursor-pointer"
                                >
                                  Reset to USDA
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-6 py-4 border-t border-[#E4E8E6] bg-[#FAFDFB] flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={includedCount === 0}
              onClick={onConfirmScan}
              className="px-5 py-2.5 rounded-lg bg-[#166534] text-white text-sm font-semibold hover:bg-[#14532D] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Add {includedCount} item{includedCount === 1 ? '' : 's'} to my fridge
            </button>
            <button
              type="button"
              onClick={onResetScan}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#D4DBD7] bg-white text-sm font-medium text-[#52605A] hover:text-[#111815] hover:bg-[#F1F5F3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Start over
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
      <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#111815]">Scan a receipt</h1>
          <p className="mt-1 text-sm text-[#52605A]">
            Upload a receipt photo or pick a golden-set test sample. Your chosen AI model reads the
            items, you verify them, and USDA FoodKeeper sets every use-by date.
          </p>
        </div>

        <ModelPickerInline
          label="Vision model"
          task="vision"
          value={visionModel}
          providers={providers}
          openRouterModels={openRouterModels}
          openRouterConnected={openRouterConnected}
          onChange={onChangeVisionModel}
          onConnectOpenRouter={onConnectOpenRouter}
          onOpenSettings={onOpenSettings}
        />

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPickFile(f);
            e.target.value = '';
          }}
        />

        <div
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) onPickFile(f);
          }}
          className={`rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors cursor-pointer ${
            scan && !scan.sampleId
              ? 'border-[#166534] bg-[#F0FDF4]/60'
              : 'border-[#CFD8D3] bg-[#F8FAF9] hover:border-[#166534] hover:bg-[#F3F8F5]'
          }`}
        >
          <Upload className="w-6 h-6 text-[#166534] mx-auto" aria-hidden="true" />
          <div className="mt-2.5 text-sm font-semibold text-[#111815]">
            {scan && !scan.sampleId
              ? 'Receipt photo selected · click to choose another'
              : 'Click to upload a receipt photo, or drop it here'}
          </div>
          <div className="mt-1 text-xs text-[#52605A]">
            JPG, PNG, or WebP up to 20 MB · photos are never stored after scanning
          </div>
        </div>

        <div>
          <h2 className="text-sm font-bold text-[#111815]">
            Or test with a golden-set sample receipt
          </h2>
          <p className="mt-0.5 text-xs text-[#52605A]">
            AI reads of sample receipts are scored automatically against answer keys in Settings ›
            Test log so you can benchmark models.
          </p>

          <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {SAMPLES.map((s) => {
              const selected = scan?.sampleId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onPickSample(s)}
                  className={`group rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#166534] bg-[#F0FDF4] ring-1 ring-[#166534]'
                      : 'border-[#E4E8E6] bg-white hover:border-[#94A39D]'
                  }`}
                >
                  <div className="aspect-[4/3] w-full overflow-hidden rounded-md bg-[#F1F5F3] border border-[#ECEFED]">
                    <img
                      src={s.imgUrl}
                      alt={`Sample receipt ${s.id} — ${s.short}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-top"
                    />
                  </div>
                  <div className="mt-2 text-xs font-semibold text-[#111815]">
                    {s.id} · {s.short}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#52605A] line-clamp-2">
                    {s.key.difficulty}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {scan?.error && (
          <div
            role="alert"
            className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B] flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{scan.error}</span>
          </div>
        )}

        {!aiReady && (
          <div className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]">
            The selected provider ({selectedProvider?.name}) needs its server secret (
            <code className="font-mono">{selectedProvider?.envVar}</code>) configured in Settings ›
            Secrets. Switch to a ready provider above or use “Fill from answer key” to demo.
          </div>
        )}

        {scan?.phase === 'reading' && (
          <div
            aria-live="polite"
            className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3.5 text-xs text-[#14532D] flex items-center gap-3"
          >
            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            <div>
              <div className="font-semibold">
                {visionModel.model} is reading the receipt and matching each item to USDA
                FoodKeeper…
              </div>
              <div className="mt-0.5 text-[#166534]">
                Next: you review and edit the list before anything is saved.
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={!scan || scan.phase === 'reading' || !aiReady}
            onClick={onReadReceipt}
            className="px-5 py-2.5 rounded-lg bg-[#166534] text-white text-sm font-semibold hover:bg-[#14532D] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {scan?.phase === 'reading' ? 'Reading receipt…' : 'Read receipt with AI'}
          </button>

          {scan?.sampleId && (
            <button
              type="button"
              disabled={scan.phase === 'reading'}
              onClick={onFillFromKey}
              className="px-4 py-2.5 rounded-lg border border-[#D4DBD7] bg-white text-sm font-medium text-[#111815] hover:bg-[#F1F5F3] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Fill from answer key (no AI)
            </button>
          )}
        </div>
      </section>

      {/* Right column: Receipt preview */}
      <aside className="rounded-xl border border-[#E4E8E6] bg-white p-5">
        <h2 className="text-sm font-bold text-[#111815]">Selected receipt preview</h2>
        {scan ? (
          <div className="mt-3 space-y-3">
            <div className="overflow-hidden rounded-lg border border-[#E4E8E6] bg-[#F8FAF9]">
              <img
                src={scan.url}
                alt="Selected grocery receipt"
                referrerPolicy="no-referrer"
                className="w-full max-h-[480px] object-contain mx-auto"
              />
            </div>

            {scan.sampleId && (
              <label className="flex items-start gap-2 text-xs text-[#33413B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={scan.dateToday}
                  onChange={(e) => onToggleDateToday(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#166534] rounded cursor-pointer"
                />
                <span>Demo: treat today ({niceDate(todayIso)}) as the purchase date</span>
              </label>
            )}
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-dashed border-[#E4E8E6] bg-[#F8FAF9] px-4 py-12 text-center text-xs text-[#52605A]">
            Upload a receipt photo or select Sample A, B, or C to preview it here.
          </div>
        )}
      </aside>
    </div>
  );
}
