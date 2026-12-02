import { useState } from 'react';
import { Link2, SlidersHorizontal } from 'lucide-react';
import type { ModelChoice, ProviderId, ProviderInfo, ProviderModelOption } from '../types';

interface ModelPickerInlineProps {
  label: string;
  task: 'vision' | 'recipe';
  value: ModelChoice;
  providers: ProviderInfo[];
  openRouterModels: ProviderModelOption[];
  openRouterConnected: boolean;
  onChange: (next: ModelChoice) => void;
  onConnectOpenRouter: () => void;
  onOpenSettings: () => void;
}

export function ModelPickerInline({
  label,
  task,
  value,
  providers,
  openRouterModels,
  openRouterConnected,
  onChange,
  onConnectOpenRouter,
  onOpenSettings,
}: ModelPickerInlineProps) {
  const [customMode, setCustomMode] = useState(false);

  const activeProvider =
    providers.find((p) => p.id === value.provider) ??
    providers.find((p) => p.configured) ??
    providers[0];

  if (!activeProvider) return null;

  const baseModels =
    activeProvider.id === 'openrouter' && openRouterModels.length > 0
      ? openRouterModels
      : activeProvider.models;

  const filteredModels =
    task === 'vision' ? baseModels.filter((m) => m.supportsVision) : baseModels;
  const modelsToShow = filteredModels.length ? filteredModels : baseModels;
  const isCustomModel =
    customMode || !modelsToShow.some((m) => m.id === value.model);

  const handleProviderChange = (nextId: ProviderId) => {
    const nextProv = providers.find((p) => p.id === nextId);
    if (!nextProv) return;
    setCustomMode(false);
    onChange({
      provider: nextProv.id,
      model: task === 'vision' ? nextProv.defaultVisionModel : nextProv.defaultRecipeModel,
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 px-3.5 rounded-lg border border-[#E4E8E6] bg-[#F8FAF9] text-sm">
      <span className="text-xs font-medium text-[#52605A] whitespace-nowrap shrink-0">
        {label}
      </span>

      <select
        aria-label={`${label} provider`}
        value={activeProvider.id}
        onChange={(e) => handleProviderChange(e.target.value as ProviderId)}
        className="h-8 rounded-md border border-[#D4DBD7] bg-white px-2.5 text-xs font-medium text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/30 focus:border-[#166534]"
      >
        {providers.map((p) => (
          <option key={p.id} value={p.id} disabled={!p.configured}>
            {p.name}
            {p.id === 'openrouter' && openRouterConnected
              ? ' (Connected)'
              : p.configured
                ? ''
                : p.id === 'openrouter'
                  ? ' (Connect account)'
                  : ' (set secret)'}
          </option>
        ))}
      </select>

      {isCustomModel ? (
        <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
          <input
            type="text"
            aria-label={`${label} custom model ID`}
            value={value.model}
            onChange={(e) =>
              onChange({ provider: activeProvider.id, model: e.target.value })
            }
            placeholder="Enter any model ID (e.g. anthropic/claude-sonnet-4.5)"
            className="h-8 flex-1 min-w-[150px] rounded-md border border-[#D4DBD7] bg-white px-2.5 text-xs font-mono text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/30 focus:border-[#166534]"
          />
          <button
            type="button"
            onClick={() => {
              setCustomMode(false);
              onChange({
                provider: activeProvider.id,
                model:
                  task === 'vision'
                    ? activeProvider.defaultVisionModel
                    : activeProvider.defaultRecipeModel,
              });
            }}
            className="text-xs text-[#52605A] hover:text-[#111815] underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            List
          </button>
        </div>
      ) : (
        <select
          aria-label={`${label} model`}
          value={value.model}
          onChange={(e) => {
            if (e.target.value === '__custom__') {
              setCustomMode(true);
            } else {
              onChange({ provider: activeProvider.id, model: e.target.value });
            }
          }}
          className="h-8 max-w-[260px] rounded-md border border-[#D4DBD7] bg-white px-2.5 text-xs font-medium text-[#111815] focus:outline-none focus:ring-2 focus:ring-[#166534]/30 focus:border-[#166534]"
        >
          {modelsToShow.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value="__custom__">Type custom model ID…</option>
        </select>
      )}

      <div className="ml-auto flex items-center gap-3 shrink-0">
        {!openRouterConnected && (
          <button
            type="button"
            onClick={onConnectOpenRouter}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#166534] hover:text-[#14532D] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            Connect OpenRouter
          </button>
        )}
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#52605A] hover:text-[#111815] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          All models
        </button>
      </div>
    </div>
  );
}
