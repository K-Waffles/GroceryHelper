import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  LogOut,
  Search,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { testModelConnection } from '../lib/aiClient';
import { DIETS, FK, SUGGEST_DAYS } from '../lib/foodkeeper';
import type {
  AppState,
  ModelChoice,
  OpenRouterAccountMeta,
  ProviderId,
  ProviderInfo,
  ProviderModelOption,
} from '../types';

interface SettingsViewProps {
  state: AppState;
  providers: ProviderInfo[];
  openRouterAccount: OpenRouterAccountMeta | null;
  openRouterModels: ProviderModelOption[];
  openRouterConnecting: boolean;
  popupBlockedUrl: string | null;
  onConnectOpenRouter: () => void;
  onDisconnectOpenRouter: () => void;
  onChangeVisionModel: (next: ModelChoice) => void;
  onChangeRecipeModel: (next: ModelChoice) => void;
  onToggleDiet: (diet: string) => void;
  onChangeDislikes: (dislikes: string) => void;
  onClearTests: () => void;
  onToggleDemo: (enabled: boolean) => void;
  onDeleteAllData: () => void;
}

interface TestResultState {
  loading: boolean;
  ok?: boolean;
  message?: string;
}

function ModelTaskCard({
  title,
  subtitle,
  task,
  value,
  providers,
  openRouterModels,
  openRouterConnected,
  onChange,
}: {
  title: string;
  subtitle: string;
  task: 'vision' | 'recipe';
  value: ModelChoice;
  providers: ProviderInfo[];
  openRouterModels: ProviderModelOption[];
  openRouterConnected: boolean;
  onChange: (next: ModelChoice) => void;
}) {
  const [testState, setTestState] = useState<TestResultState>({ loading: false });
  const [modelSearch, setModelSearch] = useState('');

  const activeProvider =
    providers.find((p) => p.id === value.provider) ??
    providers.find((p) => p.configured) ??
    providers[0];

  const baseModels = useMemo(() => {
    if (!activeProvider) return [];
    const list =
      activeProvider.id === 'openrouter' && openRouterModels.length > 0
        ? openRouterModels
        : activeProvider.models;
    const filtered = task === 'vision' ? list.filter((m) => m.supportsVision) : list;
    return filtered.length ? filtered : list;
  }, [activeProvider, openRouterModels, task]);

  const searchedModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return baseModels;
    return baseModels.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.note.toLowerCase().includes(q)
    );
  }, [baseModels, modelSearch]);

  if (!activeProvider) return null;

  const handleProviderChange = (nextId: ProviderId) => {
    const nextProv = providers.find((p) => p.id === nextId);
    if (!nextProv) return;
    setTestState({ loading: false });
    setModelSearch('');
    onChange({
      provider: nextProv.id,
      model: task === 'vision' ? nextProv.defaultVisionModel : nextProv.defaultRecipeModel,
    });
  };

  const runTest = async () => {
    setTestState({ loading: true });
    try {
      const res = await testModelConnection(value);
      if (res.ok) {
        setTestState({
          loading: false,
          ok: true,
          message: `Connected to ${res.model} (${res.ms} ms)`,
        });
      } else {
        setTestState({
          loading: false,
          ok: false,
          message: res.error || 'Connection test failed.',
        });
      }
    } catch (err: unknown) {
      setTestState({
        loading: false,
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    }
  };

  return (
    <div className="rounded-lg border border-[#E4E8E6] bg-[#F8FAF9] p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold text-[#111815]">{title}</h3>
        <p className="mt-0.5 text-xs text-[#52605A]">{subtitle}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-[#52605A] mb-1">Provider</label>
          <select
            value={activeProvider.id}
            onChange={(e) => handleProviderChange(e.target.value as ProviderId)}
            className="w-full h-9 rounded-lg border border-[#D4DBD7] bg-white px-3 text-xs font-medium text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.configured}>
                {p.name}
                {p.id === 'openrouter' && openRouterConnected
                  ? ' — Connected'
                  : p.configured
                    ? ' — Ready'
                    : p.id === 'openrouter'
                      ? ' — Connect account above'
                      : ` — Set ${p.envVar}`}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#52605A] mb-1">
            {activeProvider.id === 'openrouter'
              ? `Choose model (${searchedModels.length} available)`
              : 'Preset model'}
          </label>
          <select
            value={
              searchedModels.some((m) => m.id === value.model) ? value.model : '__custom__'
            }
            onChange={(e) => {
              if (e.target.value !== '__custom__') {
                setTestState({ loading: false });
                onChange({ provider: activeProvider.id, model: e.target.value });
              }
            }}
            className="w-full h-9 rounded-lg border border-[#D4DBD7] bg-white px-3 text-xs font-medium text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
          >
            {searchedModels.slice(0, 120).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} {m.note ? `(${m.note})` : ''}
              </option>
            ))}
            <option value="__custom__">Custom model ID (type below)</option>
          </select>
        </div>
      </div>

      {activeProvider.id === 'openrouter' && baseModels.length > 10 && (
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[#75847D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="Filter OpenRouter models (e.g. claude, gpt-4o, gemini, llama, free)…"
            aria-label={`Filter OpenRouter models for ${title}`}
            className="w-full h-8 pl-8 pr-3 rounded-lg border border-[#D4DBD7] bg-white text-xs text-[#111815] placeholder:text-[#75847D] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
          />
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-[#52605A] mb-1">
          Model ID (editable for any model supported by {activeProvider.name})
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={value.model}
            onChange={(e) => {
              setTestState({ loading: false });
              onChange({ provider: activeProvider.id, model: e.target.value });
            }}
            placeholder={
              task === 'vision'
                ? activeProvider.defaultVisionModel
                : activeProvider.defaultRecipeModel
            }
            className="flex-1 min-w-[200px] h-9 rounded-lg border border-[#D4DBD7] bg-white px-3 text-xs font-mono text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/25 focus:border-[#166534]"
          />
          <button
            type="button"
            disabled={!activeProvider.configured || testState.loading}
            onClick={runTest}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#D4DBD7] bg-white text-xs font-semibold text-[#111815] hover:bg-[#EFF3F1] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {testState.loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Zap className="w-3.5 h-3.5 text-[#166534]" aria-hidden="true" />
            )}
            Test model
          </button>
        </div>
      </div>

      {testState.message && (
        <div
          className={`flex items-center gap-1.5 text-xs font-medium ${
            testState.ok ? 'text-[#15803D]' : 'text-[#DC2626]'
          }`}
        >
          {testState.ok ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{testState.message}</span>
        </div>
      )}
    </div>
  );
}

export function SettingsView({
  state,
  providers,
  openRouterAccount,
  openRouterModels,
  openRouterConnecting,
  popupBlockedUrl,
  onConnectOpenRouter,
  onDisconnectOpenRouter,
  onChangeVisionModel,
  onChangeRecipeModel,
  onToggleDiet,
  onChangeDislikes,
  onClearTests,
  onToggleDemo,
  onDeleteAllData,
}: SettingsViewProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const openRouterConnected = Boolean(openRouterAccount?.connected);

  return (
    <div className="space-y-6">
      {/* Connect Your Own AI Account (OpenRouter OAuth PKCE) */}
      <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-xl font-bold tracking-tight text-[#111815]">
              AI models & account connection
            </h1>
            <p className="mt-1 text-sm text-[#52605A]">
              Connect your own OpenRouter account with one click to unlock 300+ models—Claude,
              GPT-4o, Gemini, Llama, Qwen, and Mistral—billed directly to your account. Google
              Gemini is always available as a built-in default.
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-[#D4DBD7] bg-[#F8FAF9] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#111815]">
              <span>OpenRouter account</span>
              <span className="text-[#94A39D] font-normal" aria-hidden="true">·</span>
              <span
                className={`text-xs font-semibold ${
                  openRouterConnected ? 'text-[#15803D]' : 'text-[#52605A]'
                }`}
              >
                {openRouterConnected ? 'Connected' : 'Not connected'}
              </span>
            </div>
            {openRouterConnected && openRouterAccount ? (
              <p className="text-xs text-[#52605A]">
                Signed in as <strong className="text-[#111815]">{openRouterAccount.label}</strong>
                {openRouterAccount.limitRemaining != null && (
                  <>
                    {' · '}
                    <span className="font-mono tabular-nums text-[#111815]">
                      ${openRouterAccount.limitRemaining.toFixed(2)} remaining
                    </span>
                  </>
                )}
                {openRouterModels.length > 0 && (
                  <> · {openRouterModels.length} live models loaded</>
                )}
                . Session stays strictly in memory until you disconnect or reload.
              </p>
            ) : (
              <p className="text-xs text-[#52605A]">
                Uses OpenRouter’s official OAuth PKCE flow in a secure popup—no manual API key
                copying required. Your credentials stay on the server for this session only.
              </p>
            )}

            {popupBlockedUrl && (
              <div className="pt-1.5 text-xs text-[#B45309]">
                Your browser blocked the popup.{' '}
                <a
                  href={popupBlockedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#166534] underline underline-offset-2"
                >
                  Open OpenRouter sign-in
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {openRouterConnected ? (
              <button
                type="button"
                onClick={onDisconnectOpenRouter}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#D4DBD7] bg-white text-xs font-semibold text-[#111815] hover:border-[#FCA5A5] hover:text-[#DC2626] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                disabled={openRouterConnecting}
                onClick={onConnectOpenRouter}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {openRouterConnecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {openRouterConnecting ? 'Opening OpenRouter…' : 'Connect with OpenRouter'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ModelTaskCard
            title="Receipt reader (Vision)"
            subtitle="Reads receipt photos, parses prices & discounts, and maps items to USDA FoodKeeper."
            task="vision"
            value={state.ai.vision}
            providers={providers}
            openRouterModels={openRouterModels}
            openRouterConnected={openRouterConnected}
            onChange={onChangeVisionModel}
          />
          <ModelTaskCard
            title="Recipe planner (Text)"
            subtitle="Streams 3 fast meals built around what expires soonest, respecting your diet profile."
            task="recipe"
            value={state.ai.recipe}
            providers={providers}
            openRouterModels={openRouterModels}
            openRouterConnected={openRouterConnected}
            onChange={onChangeRecipeModel}
          />
        </div>

        <div className="pt-2">
          <h2 className="text-sm font-bold text-[#111815]">All supported providers</h2>
          <p className="mt-1 text-xs text-[#52605A]">
            Users can connect OpenRouter directly above, or self-hosters can enable direct
            server-side providers via environment secrets.
          </p>

          <div className="mt-3 overflow-x-auto rounded-lg border border-[#E4E8E6]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E4E8E6] bg-[#F8FAF9] text-[#52605A]">
                  <th className="py-2.5 px-3.5 font-semibold">Provider</th>
                  <th className="py-2.5 px-3.5 font-semibold">Protocol</th>
                  <th className="py-2.5 px-3.5 font-semibold">Status</th>
                  <th className="py-2.5 px-3.5 font-semibold">Connection method</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEFED]">
                {providers.map((p) => (
                  <tr key={p.id} className="hover:bg-[#FAFDFB]">
                    <td className="py-2.5 px-3.5">
                      <div className="font-semibold text-[#111815]">{p.name}</div>
                      <div className="text-[11px] text-[#52605A]">{p.description}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-[#52605A] whitespace-nowrap">
                      {p.protocol}
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          p.configured ? 'text-[#15803D]' : 'text-[#52605A]'
                        }`}
                      >
                        {p.id === 'openrouter' && openRouterConnected
                          ? 'Connected (OAuth)'
                          : p.configured
                            ? 'Ready'
                            : 'Not configured'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#33413B] whitespace-nowrap">
                      {p.envVar}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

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

      {/* Golden-set test log */}
      <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#111815]">
              Test log · sample receipt benchmarks
            </h2>
            <p className="mt-0.5 text-xs text-[#52605A]">
              Every AI read of Sample A, B, or C is automatically scored against its answer key so
              you can compare accuracy and speed across models.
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
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#33413B] whitespace-nowrap">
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
            No runs logged yet. Scan Sample A, B, or C with any AI model to record a benchmark row.
          </p>
        )}
      </section>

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
              <span>Show +1 day and +3 days buttons for testing</span>
            </label>
            <p className="mt-1.5 text-xs text-[#52605A] leading-relaxed">
              Skip ahead to preview expiring reminders, nudge banners, and daily check-ins. Turning
              demo mode off returns the app to today’s real date.
            </p>
          </div>

          <div className="pt-4 border-t border-[#ECEFED]">
            <h2 className="text-base font-bold text-[#111815]">Privacy & local storage</h2>
            <p className="mt-1.5 text-xs text-[#52605A] leading-relaxed">
              Receipt photos are sent only to the AI provider you select to extract grocery lines
              and are never stored on disk. Prompts instruct models to ignore card numbers, member
              IDs, and personal names. Your fridge list, diet profile, and check-ins stay in your
              browser’s local storage. OpenRouter OAuth sessions live strictly in memory.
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
          <p className="pt-2 border-t border-[#ECEFED] text-[11px] text-[#75847D]">
            Grocery AI · Open multi-model edition · Sample receipts are fictional
          </p>
        </section>
      </div>
    </div>
  );
}
