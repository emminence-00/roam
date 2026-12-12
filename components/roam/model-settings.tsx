"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type { ModelDescriptor } from "@/lib/llm/catalog";
import type { LlmProviderId, ModelConfig } from "@/lib/types";

export interface ProviderStatusInfo {
  provider: LlmProviderId;
  configured: boolean;
  envVar: string;
  baseUrl: string;
}

interface ModelSettingsPanelProps {
  catalog: ModelDescriptor[];
  config: ModelConfig | null;
  providers: ProviderStatusInfo[];
  onChange: (config: ModelConfig) => void;
}

const PROVIDER_LABELS: Record<LlmProviderId, string> = {
  nvidia: "NVIDIA NIM",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  "openai-compatible": "OpenAI-compatible",
};

const CUSTOM = "__custom__";

function ModelSelect({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  options: ModelDescriptor[];
  onChange: (value: string) => void;
}) {
  const known = options.some((o) => o.id === value);
  const [customMode, setCustomMode] = useState(!known && Boolean(value));
  const [customValue, setCustomValue] = useState(known ? "" : value);

  useEffect(() => {
    const isKnown = options.some((o) => o.id === value);
    setCustomMode(!isKnown && Boolean(value));
    if (isKnown) setCustomValue("");
  }, [value, options]);

  return (
    <div className="space-y-1">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      <select
        aria-label={label}
        value={customMode ? CUSTOM : value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) {
            setCustomMode(true);
            setCustomValue(value);
            return;
          }
          setCustomMode(false);
          onChange(e.target.value);
        }}
        className="h-9 w-full rounded-md border border-border bg-card px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {options.length === 0 && <option value="">No models available</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
        <option value={CUSTOM}>Custom model id…</option>
      </select>
      {customMode && (
        <Input
          value={customValue}
          placeholder="provider/model-id"
          className="h-8 font-mono text-xs"
          onChange={(e) => {
            setCustomValue(e.target.value);
            if (e.target.value.trim()) onChange(e.target.value.trim());
          }}
        />
      )}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function ModelSettingsPanel({
  catalog,
  config,
  providers,
  onChange,
}: ModelSettingsPanelProps) {
  const provider = config?.provider ?? "nvidia";

  const providerModels = useMemo(
    () => catalog.filter((m) => m.provider === provider),
    [catalog, provider]
  );

  const agentModels = useMemo(
    () => providerModels.filter((m) => m.capabilities.tools),
    [providerModels]
  );
  const jsonModels = useMemo(
    () => providerModels.filter((m) => m.capabilities.json),
    [providerModels]
  );
  const visionModels = useMemo(
    () => providerModels.filter((m) => m.capabilities.vision),
    [providerModels]
  );

  const status = providers.find((p) => p.provider === provider);

  function update(patch: Partial<ModelConfig>) {
    onChange({
      provider,
      agent_model: config?.agent_model ?? "",
      json_model: config?.json_model ?? "",
      vision_model: config?.vision_model ?? "",
      temperature: config?.temperature ?? 0.7,
      max_tokens: config?.max_tokens ?? 1800,
      fallback_models: config?.fallback_models ?? [],
      ...patch,
    });
  }

  return (
    <div className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold">Models</span>
        {status ? (
          <Badge
            variant={status.configured ? "secondary" : "outline"}
            className="font-mono text-[10px]"
          >
            {status.configured ? status.envVar : `${status.envVar} missing`}
          </Badge>
        ) : null}
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Provider
        </label>
        <select
          aria-label="Provider"
          value={provider}
          onChange={(e) => {
            const next = e.target.value as LlmProviderId;
            const nextModels = catalog.filter((m) => m.provider === next);
            const agent =
              nextModels.find((m) => m.capabilities.tools) ?? nextModels[0];
            const vision =
              nextModels.find((m) => m.capabilities.vision) ?? nextModels[0];
            onChange({
              provider: next,
              agent_model: agent?.id ?? "",
              json_model: agent?.id ?? "",
              vision_model: vision?.id ?? "",
              temperature: config?.temperature ?? 0.7,
              max_tokens: config?.max_tokens ?? 1800,
              fallback_models: [],
            });
          }}
          className="h-9 w-full rounded-md border border-border bg-card px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {(Object.keys(PROVIDER_LABELS) as LlmProviderId[]).map((id) => (
            <option key={id} value={id}>
              {PROVIDER_LABELS[id]}
            </option>
          ))}
        </select>
        {status && (
          <p className="text-[11px] text-muted-foreground">
            Endpoint: <span className="font-mono">{status.baseUrl}</span>
          </p>
        )}
      </div>

      <ModelSelect
        label="Copy model (ad writing)"
        value={config?.agent_model ?? ""}
        options={agentModels}
        onChange={(value) => update({ agent_model: value })}
      />
      <ModelSelect
        label="JSON model (strict output)"
        value={config?.json_model ?? ""}
        options={jsonModels}
        onChange={(value) => update({ json_model: value })}
      />
      <ModelSelect
        label="Vision model (reads your product media)"
        hint="Looks at the uploaded photo before writing the ad."
        value={config?.vision_model ?? ""}
        options={visionModels}
        onChange={(value) => update({ vision_model: value })}
      />

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">
            Temperature
          </label>
          <Input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={config?.temperature ?? 0.7}
            onChange={(e) =>
              update({ temperature: Number(e.target.value) || 0 })
            }
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">
            Max tokens
          </label>
          <Input
            type="number"
            min={256}
            max={32000}
            step={256}
            value={config?.max_tokens ?? 1800}
            onChange={(e) =>
              update({ max_tokens: Number(e.target.value) || 1800 })
            }
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground">
          Fallback models (comma separated)
        </label>
        <Input
          value={(config?.fallback_models ?? []).join(", ")}
          placeholder="nvidia/nemotron-3-nano-30b-a3b, claude-haiku-5-5"
          className="h-8 font-mono text-xs"
          onChange={(e) =>
            update({
              fallback_models: e.target.value
                .split(",")
                .map((m) => m.trim())
                .filter(Boolean),
            })
          }
        />
        <p className="text-[11px] text-muted-foreground">
          Tried in order when the primary model errors out.
        </p>
      </div>
    </div>
  );
}
