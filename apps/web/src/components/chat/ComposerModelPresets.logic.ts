import {
  getDescriptorStringValue,
  isReasoningSelect,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type {
  ModelFavorite,
  ModelSelection,
  ProviderInstanceId,
  ProviderOptionSelection,
  ServerProviderModel,
} from "@t3tools/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  createModelSelection,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";

import { getProviderModelCapabilities } from "../../providerModels";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";
import { resolveEffortGlyph } from "./EffortGlyph";
import { resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { getTriggerDisplayModelName, type ModelEsque } from "./providerIconUtils";
import { isSameModelPreset, modelPresetKey } from "../../modelPresetsStore";

const MAX_AUTO_PRESETS = 4;

const PREFERRED_AUTO_PRESET_PATTERNS: ReadonlyArray<{
  readonly match: (model: ModelEsque) => boolean;
}> = [
  { match: (model) => /\bneon\b/i.test(`${model.name} ${model.slug}`) },
  { match: (model) => /\bhydrogen\b/i.test(`${model.name} ${model.slug}`) },
  {
    match: (model) =>
      /6\.2/i.test(`${model.name} ${model.slug}`) && !/astra/i.test(`${model.name} ${model.slug}`),
  },
  { match: (model) => /astra/i.test(`${model.name} ${model.slug}`) },
];

function buildHighEffortPresetSelection(
  entry: ProviderInstanceEntry,
  model: ModelEsque,
): ModelSelection {
  const caps = getProviderModelCapabilities(entry.models, model.slug, entry.driverKind);
  const descriptors = getProviderOptionDescriptors({ caps });
  const reasoning = descriptors.find(
    (descriptor): descriptor is Extract<typeof descriptor, { type: "select" }> =>
      descriptor.type === "select" && isReasoningSelect(descriptor),
  );
  if (!reasoning) {
    return createModelSelection(entry.instanceId, model.slug);
  }
  const choices = selectableProviderOptionChoices(reasoning);
  const highChoice = choices.find(
    (option) =>
      option.id.toLowerCase() === "high" || option.label.toLowerCase() === "high",
  );
  if (!highChoice) {
    return createModelSelection(entry.instanceId, model.slug);
  }
  const nextOptions = buildProviderOptionSelectionsFromDescriptors(
    replaceDescriptorCurrentValue(descriptors, reasoning.id, highChoice.id),
  );
  return createModelSelection(entry.instanceId, model.slug, nextOptions);
}

export interface ResolvedModelPresetItem {
  readonly key: string;
  readonly selection: ModelSelection;
  readonly entry: ProviderInstanceEntry;
  readonly modelName: string;
  readonly effortLabel: string | null;
  readonly effortGlyph: ReturnType<typeof resolveEffortGlyph>;
  readonly fastMode: boolean;
  readonly ultracode: boolean;
  readonly isActive: boolean;
  readonly disabledReason: string | null;
}

function resolveModelOptionValues(input: {
  readonly entry: ProviderInstanceEntry;
  readonly modelSlug: string;
  readonly models: ReadonlyArray<ModelEsque>;
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
}) {
  const modelEntry = resolveModelPickerSelectedModel({
    driverKind: input.entry.driverKind,
    model: input.modelSlug,
    options: input.models,
  });
  const resolvedSlug = modelEntry?.slug ?? input.modelSlug;
  const caps = getProviderModelCapabilities(
    input.entry.models,
    resolvedSlug,
    input.entry.driverKind,
  );
  const descriptors = getProviderOptionDescriptors({
    caps,
    selections: input.options,
  });
  const selectDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<typeof descriptor, { type: "select" }> =>
      descriptor.type === "select",
  );
  const booleanDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<typeof descriptor, { type: "boolean" }> =>
      descriptor.type === "boolean",
  );
  const reasoning = selectDescriptors.find(isReasoningSelect) ?? null;
  const reasoningValue = reasoning
    ? getDescriptorStringValue(
        reasoning,
        {
          instanceId: input.entry.instanceId,
          model: resolvedSlug,
          options: input.options ?? [],
        },
        null,
      )
    : null;
  const effortGlyph =
    reasoning && reasoningValue !== null ? resolveEffortGlyph(reasoning, reasoningValue) : null;
  const effortLabel = reasoning
    ? (effortGlyph?.special ??
      getProviderOptionCurrentLabel(
        reasoning,
        {
          instanceId: input.entry.instanceId,
          model: resolvedSlug,
          options: input.options ?? [],
        },
        null,
      ))
    : null;
  const speedDescriptor =
    selectDescriptors.find((descriptor) => descriptor.id === "serviceTier") ?? null;
  const fastToggle = booleanDescriptors.find((descriptor) => descriptor.id === "fastMode") ?? null;
  const ultracodeToggle =
    booleanDescriptors.find((descriptor) => descriptor.id === "ultracode") ?? null;
  const speedValue = speedDescriptor ? getDescriptorStringValue(speedDescriptor) : null;
  const fastMode =
    speedValue === "fast" ||
    speedValue === "ultrafast" ||
    fastToggle?.currentValue === true;
  const ultracode = ultracodeToggle?.currentValue === true || reasoningValue === "ultracode";

  return {
    modelEntry,
    resolvedSlug,
    descriptors,
    reasoningId: reasoning?.id ?? null,
    reasoningValue,
    effortLabel,
    effortGlyph,
    fastMode,
    ultracode,
  };
}

function pickRepresentativeIndices(count: number): ReadonlyArray<number> {
  if (count <= 1) return [];
  if (count === 2) return [0, 1];
  if (count === 3) return [0, 1, 2];
  return [0, Math.floor((count - 1) / 2), count - 1];
}

export function deriveAutoModelPresets(input: {
  readonly favorites: ReadonlyArray<typeof ModelFavorite.Type>;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly stickyOptionsByModelByProvider: Partial<
    Record<ProviderInstanceId, Partial<Record<string, ReadonlyArray<ProviderOptionSelection>>>>
  >;
  readonly activeSelection: ModelSelection;
  readonly getModelDisabledReason?: ((instanceId: ProviderInstanceId, model: string) => string | null) | undefined;
}): ReadonlyArray<ModelSelection> {
  const preferredSelections: ModelSelection[] = [];
  for (const target of PREFERRED_AUTO_PRESET_PATTERNS) {
    for (const entry of input.instanceEntries) {
      if (!isProviderInstancePickerReady(entry)) continue;
      const models = input.modelOptionsByInstance.get(entry.instanceId) ?? [];
      const matched = models.find(
        (model) =>
          !model.isUnavailable &&
          target.match(model) &&
          !input.getModelDisabledReason?.(entry.instanceId, model.slug),
      );
      if (!matched) continue;
      const candidate = buildHighEffortPresetSelection(entry, matched);
      if (!preferredSelections.some((existing) => isSameModelPreset(existing, candidate))) {
        preferredSelections.push(candidate);
      }
      break;
    }
  }
  if (preferredSelections.length > 0) {
    return preferredSelections;
  }

  const favoriteSelections: ModelSelection[] = [];
  for (const favorite of input.favorites) {
    if (favoriteSelections.length >= MAX_AUTO_PRESETS) break;
    const entry = input.instanceEntries.find(
      (candidate) =>
        candidate.instanceId === favorite.provider && isProviderInstancePickerReady(candidate),
    );
    if (!entry) continue;
    const models = input.modelOptionsByInstance.get(entry.instanceId) ?? [];
    const matched = resolveModelPickerSelectedModel({
      driverKind: entry.driverKind,
      model: favorite.model,
      options: models,
    });
    if (!matched || matched.isUnavailable) continue;
    if (input.getModelDisabledReason?.(entry.instanceId, matched.slug)) continue;
    const stickyOptions = input.stickyOptionsByModelByProvider[entry.instanceId]?.[matched.slug];
    const candidate = createModelSelection(entry.instanceId, matched.slug, stickyOptions);
    if (!favoriteSelections.some((existing) => isSameModelPreset(existing, candidate))) {
      favoriteSelections.push(candidate);
    }
  }
  if (favoriteSelections.length >= 2) {
    return favoriteSelections;
  }

  const activeEntry = input.instanceEntries.find(
    (candidate) =>
      candidate.instanceId === input.activeSelection.instanceId &&
      isProviderInstancePickerReady(candidate),
  );
  if (activeEntry) {
    const models = input.modelOptionsByInstance.get(activeEntry.instanceId) ?? [];
    const matched = resolveModelPickerSelectedModel({
      driverKind: activeEntry.driverKind,
      model: input.activeSelection.model,
      options: models,
    });
    if (matched && !matched.isUnavailable) {
      const caps = getProviderModelCapabilities(
        activeEntry.models,
        matched.slug,
        activeEntry.driverKind,
      );
      const descriptors = getProviderOptionDescriptors({
        caps,
        selections: input.activeSelection.options,
      });
      const reasoning = descriptors.find(
        (descriptor): descriptor is Extract<typeof descriptor, { type: "select" }> =>
          descriptor.type === "select" && isReasoningSelect(descriptor),
      );
      const choices = reasoning ? selectableProviderOptionChoices(reasoning) : [];
      if (reasoning && choices.length >= 2) {
        return pickRepresentativeIndices(choices.length).map((index) => {
          const choice = choices[index]!;
          const nextOptions = buildProviderOptionSelectionsFromDescriptors(
            replaceDescriptorCurrentValue(descriptors, reasoning.id, choice.id),
          );
          return createModelSelection(activeEntry.instanceId, matched.slug, nextOptions);
        });
      }
    }
  }

  return favoriteSelections;
}

export function resolveVisibleModelPresets(input: {
  readonly presets: ReadonlyArray<ModelSelection>;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly activeSelection: ModelSelection;
  readonly getModelDisabledReason?: ((instanceId: ProviderInstanceId, model: string) => string | null) | undefined;
}): ReadonlyArray<ResolvedModelPresetItem> {
  const activeEntry = input.instanceEntries.find(
    (candidate) => candidate.instanceId === input.activeSelection.instanceId,
  );
  const activeModels = input.modelOptionsByInstance.get(input.activeSelection.instanceId) ?? [];
  const activeInfo = activeEntry
    ? resolveModelOptionValues({
        entry: activeEntry,
        modelSlug: input.activeSelection.model,
        models: activeModels,
        options: input.activeSelection.options,
      })
    : null;

  const items: ResolvedModelPresetItem[] = [];
  for (const preset of input.presets) {
    const entry = input.instanceEntries.find(
      (candidate) =>
        candidate.instanceId === preset.instanceId && isProviderInstancePickerReady(candidate),
    );
    if (!entry) continue;
    const models = input.modelOptionsByInstance.get(entry.instanceId) ?? [];
    const info = resolveModelOptionValues({
      entry,
      modelSlug: preset.model,
      models,
      options: preset.options,
    });
    if (!info.modelEntry || info.modelEntry.isUnavailable) continue;
    const disabledReason =
      input.getModelDisabledReason?.(entry.instanceId, info.resolvedSlug) ?? null;
    if (disabledReason !== null) continue;

    const modelName = getTriggerDisplayModelName(info.modelEntry, entry.driverKind);
    const sameModelAsActive =
      activeEntry?.instanceId === entry.instanceId &&
      activeInfo?.resolvedSlug === info.resolvedSlug;
    const isActive =
      sameModelAsActive &&
      (info.reasoningId === null || info.reasoningValue === activeInfo?.reasoningValue) &&
      info.fastMode === (activeInfo?.fastMode ?? false) &&
      info.ultracode === (activeInfo?.ultracode ?? false);

    items.push({
      key: modelPresetKey(preset),
      selection: createModelSelection(entry.instanceId, info.resolvedSlug, preset.options),
      entry,
      modelName,
      effortLabel: info.effortLabel ?? null,
      effortGlyph: info.effortGlyph,
      fastMode: info.fastMode,
      ultracode: info.ultracode,
      isActive,
      disabledReason,
    });
  }
  return items;
}

export function buildCurrentPresetSelection(input: {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly provider: ProviderInstanceEntry["driverKind"];
  readonly modelOptions: ReadonlyArray<ProviderOptionSelection> | null | undefined;
}): ModelSelection {
  const caps = getProviderModelCapabilities(input.models, input.model, input.provider);
  const descriptors = getProviderOptionDescriptors({
    caps,
    selections: input.modelOptions,
  });
  const explicitOptions = buildProviderOptionSelectionsFromDescriptors(descriptors);
  return createModelSelection(input.instanceId, input.model, explicitOptions);
}
