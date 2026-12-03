import { useState } from 'react';
import {
  Trash2,
} from 'lucide-react';
import { DIETS, FK, SUGGEST_DAYS } from '../lib/foodkeeper';
import type { AppState } from '../types';

interface SettingsViewProps {
  state: AppState;
  onToggleDiet: (diet: string) => void;
  onChangeDislikes: (dislikes: string) => void;
  onClearTests: () => void;
  onToggleDemo: (enabled: boolean) => void;
  onDeleteAllData: () => void;
}

export function SettingsView({
  state,
  onToggleDiet,
  onChangeDislikes,
  onClearTests,
  onToggleDemo,
  onDeleteAllData,
}: SettingsViewProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div className="space-y-6">
      {/* Diet & preferences */}
      <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#111815]">Diet & preferences</h2>
          <p className="mt-0.5 text-xs text-[#52605A]">
            Recipes follow these rules and software safety checks flag conflicts before cooking.
            Saved locally on this device.
          </p>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Dietary restrictions">
          {DIETS.map((diet) => {
            const active = state.profile.diets.includes(diet);
            return (
              <button
                key={diet}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleDiet(diet)}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#166534] border-[#166534] text-white'
                    : 'bg-white border-[#D4DBD7] text-[#111815] hover:bg-[#F1F5F3]'
                }`}
              >
                {diet}
              </button>
            );
          })}
        </div>

        <div className="max-w-md">
          <label
            htmlFor="dislikes-input"
            className="block text-xs font-medium text-[#52605A] mb-1.5"
          >
            Foods you never want in recipes
          </label>
          <input
            id="dislikes-input"
            type="text"
            value={state.profile.dislikes}
            onChange={(e) => onChangeDislikes(e.target.value.slice(0, 120))}
            placeholder="e.g. mushrooms, cilantro"
            className="w-full h-9 rounded-lg border border-[#D4DBD7] bg-white px-3 text-sm text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
          />
        </div>
      </section>

      {/* Test log of sample-receipt scans (demo mode only) */}
      {state.demo && (
      <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#111815]">
              Test log · sample receipt benchmarks
            </h2>
            <p className="mt-0.5 text-xs text-[#52605A]">
              Every AI read of Sample A, B, or C is automatically scored against its answer key, so
              you can track accuracy and speed over time.
            </p>
          </div>
          {state.tests.length > 0 && (
            <button
              type="button"
              onClick={onClearTests}
              className="text-xs font-medium text-[#52605A] hover:text-[#DC2626] cursor-pointer"
            >
              Clear test log
            </button>
          )}
        </div>

        {state.tests.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-[#E4E8E6]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E4E8E6] bg-[#F8FAF9] text-[#52605A]">
                  <th className="py-2.5 px-3 font-semibold">When</th>
                  <th className="py-2.5 px-3 font-semibold">Receipt</th>
                  <th className="py-2.5 px-3 font-semibold">Model</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Items found</th>
                  <th className="py-2.5 px-3 font-semibold text-right">USDA match</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Wrong adds</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEFED]">
                {state.tests.map((t, idx) => (
                  <tr key={`${t.at}-${idx}`} className="hover:bg-[#FAFDFB]">
                    <td className="py-2.5 px-3 text-[#52605A] whitespace-nowrap">
                      {new Date(t.at).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#111815] whitespace-nowrap">
                      Sample {t.receipt}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-[#33413B] whitespace-nowrap">
                      {t.model}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#111815]">
                      {t.itemsFound}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#111815]">
                      {t.usdaMatch}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#111815]">
                      {t.wrongAdds}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#52605A]">
                      {t.seconds}s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[#52605A]">
            No runs logged yet. Scan Sample A, B, or C to record a benchmark row.
          </p>
        )}
      </section>
      )}

      {/* Demo mode, Privacy & How it works */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold text-[#111815]">Demo mode</h2>
            <label className="mt-3 flex items-start gap-2.5 text-sm text-[#111815] cursor-pointer">
              <input
                type="checkbox"
                checked={state.demo}
                onChange={(e) => onToggleDemo(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#166534] rounded cursor-pointer"
              />
              <span>Show testing and demo tools</span>
            </label>
            <p className="mt-1.5 text-xs text-[#52605A] leading-relaxed">
              Adds sample receipts with known answers (each scan gets an accuracy score and is
              saved in a test log below), plus +1 day and +3 days buttons to preview expiry
              reminders and check-ins. Turning it off hides these tools and returns the app to
              today’s real date.
            </p>
          </div>

          <div className="pt-4 border-t border-[#ECEFED]">
            <h2 className="text-base font-bold text-[#111815]">Privacy & local storage</h2>
            <p className="mt-1.5 text-xs text-[#52605A] leading-relaxed">
              Receipt photos are read by an AI model running on the computer that hosts Grocery AI
              and are never stored on disk. The AI is instructed to ignore card numbers, member
              IDs, and personal names. Your fridge list, diet profile, and check-ins stay in your
              browser’s local storage.
            </p>

            <div className="mt-4">
              {confirmDelete ? (
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-semibold text-[#111815]">
                    Delete everything on this device?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      onDeleteAllData();
                    }}
                    className="px-3.5 py-1.5 rounded-lg border border-[#DC2626] bg-[#FEF2F2] text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer"
                  >
                    Yes, delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 py-1.5 text-xs font-medium text-[#52605A] hover:text-[#111815] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:border-[#FCA5A5] hover:text-[#DC2626] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Delete all my data
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-3">
          <h2 className="text-base font-bold text-[#111815]">How it works</h2>
          <p className="text-xs leading-relaxed text-[#52605A]">
            <strong>AI never guesses how long food lasts.</strong> Shelf life always comes from the
            public-domain USDA FSIS FoodKeeper table ({FK.length} foods): Grocery AI uses the
            shorter end of each storage range counted from the purchase date. When USDA has no time
            for a food (such as milk or orange juice), the app suggests {SUGGEST_DAYS} days out and
            highlights it so you check the package date.
          </p>
          <p className="text-xs leading-relaxed text-[#52605A]">
            Items with 3–5 days left appear under <strong>Coming up</strong>. Items with 2 days or
            less trigger a quick two-step <strong>Daily check-in</strong>: mark what you ate (all
            or some), then what you tossed. Tossing partly eaten food counts roughly half its price
            as waste. Fun facts are built into the app with zero AI calls.
          </p>
          <p className="pt-2 border-t border-[#ECEFED] text-xs text-[#75847D]">
            Grocery AI · Sample receipts are fictional
          </p>
        </section>
      </div>
    </div>
  );
}
