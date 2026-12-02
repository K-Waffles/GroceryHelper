import { useState } from 'react';
import { AlertTriangle, Clock, Loader2, RefreshCw, Utensils } from 'lucide-react';
import { daysText, dietFlags, diffDays, toneOf } from '../lib/foodkeeper';
import type {
  AppState,
  GroceryItem,
  ModelChoice,
  ProviderInfo,
  ProviderModelOption,
  RecipeSuggestion,
  RecipesState,
} from '../types';
import { ModelPickerInline } from './ModelPickerInline';

interface RecipesViewProps {
  state: AppState;
  todayIso: string;
  providers: ProviderInfo[];
  openRouterModels: ProviderModelOption[];
  openRouterConnected: boolean;
  recipeModel: ModelChoice;
  recipes: RecipesState;
  onChangeRecipeModel: (next: ModelChoice) => void;
  onConnectOpenRouter: () => void;
  onOpenSettings: () => void;
  onSuggestRecipes: (fresh: boolean) => void;
  onCookRecipe: (rec: RecipeSuggestion, allUsed: boolean) => void;
  onGoToScan: () => void;
}

export function RecipesView({
  state,
  todayIso,
  providers,
  openRouterModels,
  openRouterConnected,
  recipeModel,
  recipes,
  onChangeRecipeModel,
  onConnectOpenRouter,
  onOpenSettings,
  onSuggestRecipes,
  onCookRecipe,
  onGoToScan,
}: RecipesViewProps) {
  const [cookAskTitle, setCookAskTitle] = useState<string | null>(null);

  const activeItems = state.items
    .filter((i) => i.status === 'active')
    .sort((a, b) => diffDays(a.expires, todayIso) - diffDays(b.expires, todayIso));

  const byIndex = new Map<number, GroceryItem>(
    state.items
      .map((it, idx) => [idx, it] as [number, GroceryItem])
      .filter(([, it]) => it.status === 'active')
  );

  const selectedProvider = providers.find((p) => p.id === recipeModel.provider);
  const aiReady = Boolean(selectedProvider?.configured);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#E4E8E6] bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#111815]">
              Cook with what expires first
            </h1>
            <p className="mt-1 text-sm text-[#52605A]">
              Suggests 3 quick meals (under 45 min) built around the items with the fewest days
              left, checked against your diet settings.
            </p>
          </div>
          <div className="text-xs text-[#52605A]">
            <span>Diet: </span>
            <span className="font-medium text-[#111815]">
              {state.profile.diets.length ? state.profile.diets.join(' · ') : 'No restrictions'}
            </span>
            {state.profile.dislikes && (
              <>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>Avoid: {state.profile.dislikes}</span>
              </>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="ml-2 font-medium text-[#166534] hover:underline underline-offset-2 cursor-pointer"
            >
              Change
            </button>
          </div>
        </div>

        <ModelPickerInline
          label="Recipe model"
          task="recipe"
          value={recipeModel}
          providers={providers}
          openRouterModels={openRouterModels}
          openRouterConnected={openRouterConnected}
          onChange={onChangeRecipeModel}
          onConnectOpenRouter={onConnectOpenRouter}
          onOpenSettings={onOpenSettings}
        />

        {activeItems.length > 0 ? (
          <div className="rounded-lg border border-[#ECEFED] bg-[#F8FAF9] px-4 py-3">
            <div className="text-xs font-semibold text-[#52605A]">
              Prioritizing soonest-expiring items
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              {activeItems.slice(0, 5).map((item, idx) => {
                const d = diffDays(item.expires, todayIso);
                const tone = toneOf(d);
                const toneCls =
                  tone === 'red'
                    ? 'text-[#DC2626]'
                    : tone === 'amber'
                      ? 'text-[#B45309]'
                      : 'text-[#15803D]';
                return (
                  <span key={item.id} className="inline-flex items-center gap-1">
                    {idx > 0 && (
                      <span className="text-[#CBD4CF] mr-2" aria-hidden="true">
                        /
                      </span>
                    )}
                    <span className="font-medium text-[#111815]">{item.name}</span>
                    <span className={`${toneCls} font-mono tabular-nums`}>
                      ({daysText(d)})
                    </span>
                  </span>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[#D4DBD7] bg-[#F8FAF9] px-5 py-6 text-center">
            <p className="text-sm text-[#52605A]">Your fridge is empty. Scan a receipt first.</p>
            <button
              type="button"
              onClick={onGoToScan}
              className="mt-3 px-4 py-2 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] cursor-pointer"
            >
              Scan a receipt
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!activeItems.length || recipes.loading || !aiReady}
            onClick={() => onSuggestRecipes(false)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#166534] text-white text-sm font-semibold hover:bg-[#14532D] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {recipes.loading ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Utensils className="w-4 h-4" aria-hidden="true" />
            )}
            {recipes.loading ? 'Generating recipes…' : 'Suggest 3 recipes'}
          </button>

          {recipes.list && recipes.list.length > 0 && (
            <button
              type="button"
              disabled={recipes.loading || !aiReady}
              onClick={() => onSuggestRecipes(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#D4DBD7] bg-white text-sm font-medium text-[#111815] hover:bg-[#F1F5F3] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Try different recipes
            </button>
          )}
        </div>

        {recipes.loading && (
          <div
            aria-live="polite"
            className="rounded-lg border border-[#E4E8E6] bg-[#F8FAF9] p-3.5 font-mono text-xs text-[#52605A] max-h-32 overflow-auto whitespace-pre-wrap"
          >
            {recipes.streamText || `Streaming ideas from ${recipeModel.model}…`}
          </div>
        )}

        {recipes.error && (
          <div
            role="alert"
            className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B] flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{recipes.error}</span>
          </div>
        )}
      </section>

      {recipes.list && recipes.list.length > 0 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            {recipes.list.map((rec, idx) => {
              const flags = dietFlags(rec, byIndex, state.profile.diets);
              const matchedItems = rec.uses
                .map((id) => byIndex.get(id))
                .filter((x): x is GroceryItem => Boolean(x));
              const asking = cookAskTitle === `${rec.title}-${idx}`;

              return (
                <article
                  key={`${rec.title}-${idx}`}
                  className="rounded-xl border border-[#E4E8E6] bg-white p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3.5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-base font-bold text-[#111815] leading-snug">
                          {rec.title}
                        </h2>
                        {rec.minutes && (
                          <span className="inline-flex items-center gap-1 text-xs font-mono text-[#52605A] whitespace-nowrap shrink-0 tabular-nums">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            {rec.minutes} min
                          </span>
                        )}
                      </div>
                      {rec.why && (
                        <p className="mt-1 text-xs text-[#52605A] leading-relaxed">{rec.why}</p>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-[#ECEFED] space-y-1.5 text-xs">
                      <div className="text-[#52605A]">
                        <span className="font-semibold text-[#111815]">From fridge: </span>
                        {matchedItems.length > 0
                          ? matchedItems.map((it, i) => {
                              const d = diffDays(it.expires, todayIso);
                              const tone = toneOf(d);
                              const cls =
                                tone === 'red'
                                  ? 'text-[#DC2626] font-medium'
                                  : tone === 'amber'
                                    ? 'text-[#B45309] font-medium'
                                    : 'text-[#15803D]';
                              return (
                                <span key={it.id}>
                                  {i > 0 && ' · '}
                                  <span className={cls}>{it.name}</span>
                                </span>
                              );
                            })
                          : 'None matched'}
                      </div>
                      {rec.pantry_staples.length > 0 && (
                        <div className="text-[#52605A]">
                          <span className="font-semibold text-[#111815]">Pantry: </span>
                          {rec.pantry_staples.join(', ')}
                        </div>
                      )}
                    </div>

                    {flags.length > 0 && (
                      <div className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                        <strong>Check before cooking:</strong> this recipe {flags.join('; ')}.
                      </div>
                    )}

                    <ol className="list-decimal pl-4 space-y-1.5 text-xs leading-relaxed text-[#33413B]">
                      {rec.steps.map((step, sIdx) => (
                        <li key={sIdx}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  <div className="pt-3 border-t border-[#ECEFED]">
                    {asking ? (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-[#111815]">
                          Did you use them all up?
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setCookAskTitle(null);
                              onCookRecipe(rec, true);
                            }}
                            className="px-3 py-1.5 rounded-md bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] cursor-pointer"
                          >
                            Yes, all used
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCookAskTitle(null);
                              onCookRecipe(rec, false);
                            }}
                            className="px-3 py-1.5 rounded-md border border-[#D4DBD7] bg-white text-xs font-medium text-[#111815] hover:bg-[#F1F5F3] cursor-pointer"
                          >
                            Some left over
                          </button>
                          <button
                            type="button"
                            onClick={() => setCookAskTitle(null)}
                            className="px-2 py-1.5 text-xs text-[#52605A] hover:text-[#111815] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setCookAskTitle(`${rec.title}-${idx}`)}
                          className="px-3.5 py-2 rounded-lg bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          I cooked this
                        </button>
                        <span className="text-xs text-[#52605A] tabular-nums">
                          Uses {matchedItems.length} fridge item
                          {matchedItems.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <p className="text-xs text-[#52605A] text-center">
            Recipes generated by <span className="font-mono">{recipes.model}</span>. Always verify
            ingredients for allergies; dates are guidance, not a food-safety guarantee.
          </p>
        </div>
      )}
    </div>
  );
}
