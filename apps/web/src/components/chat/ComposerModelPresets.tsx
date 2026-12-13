import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PinIcon, PinOffIcon, WorkflowIcon, XIcon } from "lucide-react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentModelPreferences } from "../../hooks/useSettings";
import { isSameModelPreset, useModelPresetsStore } from "../../modelPresetsStore";
import { cn } from "~/lib/utils";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { ComposerControl } from "./ComposerControl";
import {
  buildCurrentPresetSelection,
  deriveAutoModelPresets,
  resolveVisibleModelPresets,
} from "./ComposerModelPresets.logic";
import { EffortGlyph, FastBolt } from "./EffortGlyph";
import type { ModelEsque } from "./providerIconUtils";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import type { TraitsSelectionInput } from "./TraitsPicker";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { EnvironmentId } from "@t3tools/contracts";

export function useComposerModelPresets(input: {
  readonly environmentId: EnvironmentId;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly activeSelection: ModelSelection;
  readonly getModelDisabledReason?: ((instanceId: ProviderInstanceId, model: string) => string | null) | undefined;
}) {
  const { favorites } = useEnvironmentModelPreferences(input.environmentId);
  const stickyOptionsByModelByProvider = useComposerDraftStore(
    (store) => store.stickyOptionsByModelByProvider,
  );
  const storedPresets = useModelPresetsStore((store) => store.presets);
  const togglePreset = useModelPresetsStore((store) => store.togglePreset);
  const removePreset = useModelPresetsStore((store) => store.removePreset);

  const seedPresets =
    storedPresets === null
      ? deriveAutoModelPresets({
          favorites,
          instanceEntries: input.instanceEntries,
          modelOptionsByInstance: input.modelOptionsByInstance,
          stickyOptionsByModelByProvider,
          activeSelection: input.activeSelection,
          getModelDisabledReason: input.getModelDisabledReason,
        })
      : storedPresets;

  const visiblePresets = resolveVisibleModelPresets({
    presets: seedPresets,
    instanceEntries: input.instanceEntries,
    modelOptionsByInstance: input.modelOptionsByInstance,
    activeSelection: input.activeSelection,
    getModelDisabledReason: input.getModelDisabledReason,
  });

  return {
    seedPresets,
    visiblePresets,
    isStoredCustom: storedPresets !== null,
    isPinned: (selection: ModelSelection) =>
      (storedPresets ?? seedPresets).some((candidate) => isSameModelPreset(candidate, selection)),
    togglePreset: (selection: ModelSelection) =>
      togglePreset(selection, storedPresets === null ? seedPresets : undefined),
    removePreset: (selection: ModelSelection) =>
      removePreset(selection, storedPresets === null ? seedPresets : undefined),
  };
}

export function ComposerModelPresetBar(props: {
  readonly presets: ReturnType<typeof useComposerModelPresets>;
  readonly disabled?: boolean;
  readonly onApplyPreset: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const { visiblePresets } = props.presets;
  if (visiblePresets.length === 0) return null;

  const first = visiblePresets[0]!;
  const allSameModel = visiblePresets.every(
    (item) =>
      item.entry.instanceId === first.entry.instanceId &&
      item.selection.model === first.selection.model &&
      item.effortLabel !== null,
  );

  return (
    <div
      data-composer-model-presets="true"
      aria-label={gt`Model presets`}
      className="flex min-w-0 shrink items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {visiblePresets.map((item) => {
        const displayText =
          allSameModel && item.effortLabel ? item.effortLabel : item.modelName;
        const fullLabel = [
          item.modelName,
          item.effortLabel,
          item.fastMode ? "Fast" : null,
        ]
          .filter(Boolean)
          .join(" · ");

        return (
          <div
            key={item.key}
            className="group/preset relative inline-flex shrink-0 items-center"
          >
            <SharedTooltipTrigger
              render={
                <ComposerControl
                  size="xs"
                  data-composer-model-preset="true"
                  aria-pressed={item.isActive}
                  aria-label={gt`Preset: ${{ label: fullLabel }}`}
                  disabled={props.disabled || item.disabledReason !== null}
                  onClick={() => props.onApplyPreset(item.selection)}
                  className={cn(
                    "max-w-44 gap-1 px-1.5 text-xs group-hover/preset:pe-4.5",
                    item.isActive && "bg-accent text-accent-foreground",
                  )}
                />
              }
              label={fullLabel}
              side="top"
            >
              <ProviderInstanceIcon
                driverKind={item.entry.driverKind}
                displayName={item.entry.displayName}
                accentColor={item.entry.accentColor}
                acpRegistryAgentId={item.entry.acpRegistryAgentId}
                acpRegistryIconUrl={item.entry.acpRegistryIconUrl}
                className="size-3.5"
                iconClassName="size-3.5"
              />
              <span className="min-w-0 truncate">{displayText}</span>
              {item.effortGlyph && !allSameModel ? (
                <EffortGlyph
                  count={item.effortGlyph.count}
                  filled={item.effortGlyph.filled}
                  size="xs"
                />
              ) : !allSameModel && item.effortLabel ? (
                <span className="shrink-0 text-muted-foreground">{item.effortLabel}</span>
              ) : null}
              {item.fastMode ? <FastBolt ultra={false} /> : null}
              {item.ultracode ? (
                <WorkflowIcon aria-hidden="true" className="size-3 shrink-0" />
              ) : null}
            </SharedTooltipTrigger>
            <button
              type="button"
              aria-label={gt`Remove preset ${{ label: fullLabel }}`}
              onClick={(event) => {
                event.stopPropagation();
                props.presets.removePreset(item.selection);
              }}
              className="absolute right-0.5 top-1/2 hidden size-4 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-foreground/10 hover:text-foreground group-hover/preset:inline-flex focus-visible:inline-flex"
            >
              <XIcon aria-hidden="true" className="size-2.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function PinModelPresetButton(props: {
  readonly traits: TraitsSelectionInput | null;
  readonly seedPresets?: ReadonlyArray<ModelSelection>;
}) {
  const gt = useGT();
  const storedPresets = useModelPresetsStore((store) => store.presets);
  const togglePreset = useModelPresetsStore((store) => store.togglePreset);

  if (!props.traits?.instanceId || !props.traits.model) return null;

  const currentSelection = buildCurrentPresetSelection({
    instanceId: props.traits.instanceId,
    model: props.traits.model,
    models: props.traits.models,
    provider: props.traits.provider,
    modelOptions: props.traits.modelOptions,
  });
  const activePresets = storedPresets ?? props.seedPresets ?? [];
  const pinned = activePresets.some((candidate) =>
    isSameModelPreset(candidate, currentSelection),
  );
  const label = pinned ? gt`Unpin preset` : gt`Pin preset`;

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-pressed={pinned}
          aria-label={label}
          onClick={() =>
            togglePreset(
              currentSelection,
              storedPresets === null ? props.seedPresets : undefined,
            )
          }
          className={cn(
            "flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            pinned ? "bg-foreground/[0.09] text-foreground" : "text-muted-foreground",
          )}
        />
      }
      label={
        pinned
          ? gt`Remove current model & effort from 1-click presets`
          : gt`Pin current model & effort as 1-click preset`
      }
      side="top"
    >
      {pinned ? (
        <PinOffIcon aria-hidden="true" className="size-3.5" />
      ) : (
        <PinIcon aria-hidden="true" className="size-3.5" />
      )}
      <span>{pinned ? gt`Pinned` : gt`Pin`}</span>
    </SharedTooltipTrigger>
  );
}
