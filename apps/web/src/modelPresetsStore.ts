import { ModelSelection } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { subscribeLocalStorageKey } from "./hooks/useLocalStorage";

const STORAGE_KEY = "t3code:composer-model-presets:v1";
const StoredModelPresetsSchema = Schema.Struct({
  state: Schema.Struct({
    presets: Schema.NullOr(Schema.Array(ModelSelection)),
  }),
  version: Schema.Number,
});
const decodeStoredPresets = Schema.decodeUnknownOption(StoredModelPresetsSchema);

let lastStoredValue: string | null | undefined;

function normalizePresetOptions(
  options: ModelSelection["options"],
): ReadonlyArray<{ id: string; value: string | boolean }> {
  if (!options || options.length === 0) return [];
  return [...options].toSorted((a, b) => a.id.localeCompare(b.id));
}

export function normalizeModelPresetSelection(selection: ModelSelection): ModelSelection {
  return createModelSelection(
    selection.instanceId,
    selection.model,
    normalizePresetOptions(selection.options),
  );
}

export function modelPresetKey(selection: ModelSelection): string {
  const options = normalizePresetOptions(selection.options)
    .map((option) => `${option.id}=${String(option.value)}`)
    .join("&");
  return `${selection.instanceId}\u0000${selection.model}\u0000${options}`;
}

export function isSameModelPreset(a: ModelSelection, b: ModelSelection): boolean {
  return modelPresetKey(a) === modelPresetKey(b);
}

function readPresets(
  fallback: ReadonlyArray<ModelSelection> | null,
): ReadonlyArray<ModelSelection> | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === lastStoredValue) return fallback;
    lastStoredValue = raw;
    if (!raw) return null;
    const parsed = decodeStoredPresets(JSON.parse(raw));
    if (parsed._tag === "None") return fallback;
    const presets = parsed.value.state.presets;
    return presets === null ? null : presets.map(normalizeModelPresetSelection);
  } catch {
    return fallback;
  }
}

function persistPresets(presets: ReadonlyArray<ModelSelection> | null) {
  try {
    const raw = JSON.stringify({ state: { presets }, version: 0 });
    window.localStorage.setItem(STORAGE_KEY, raw);
    lastStoredValue = raw;
  } catch {}
}

export const useModelPresetsStore = create<{
  /** `null` means untouched so the UI can surface automatic defaults; `[]` means explicitly cleared. */
  readonly presets: ReadonlyArray<ModelSelection> | null;
  readonly togglePreset: (
    selection: ModelSelection,
    seedPresets?: ReadonlyArray<ModelSelection>,
  ) => void;
  readonly removePreset: (
    selection: ModelSelection,
    seedPresets?: ReadonlyArray<ModelSelection>,
  ) => void;
  readonly setPresets: (presets: ReadonlyArray<ModelSelection> | null) => void;
}>()((set, get) => {
  const update = (presets: ReadonlyArray<ModelSelection> | null) => {
    set({ presets });
    persistPresets(presets);
  };
  return {
    presets: readPresets(null),
    togglePreset: (selection, seedPresets) => {
      const normalized = normalizeModelPresetSelection(selection);
      const current = readPresets(get().presets) ?? seedPresets ?? [];
      const exists = current.some((candidate) => isSameModelPreset(candidate, normalized));
      const next = exists
        ? current.filter((candidate) => !isSameModelPreset(candidate, normalized))
        : [...current, normalized];
      update(next);
    },
    removePreset: (selection, seedPresets) => {
      const current = readPresets(get().presets) ?? seedPresets ?? [];
      const next = current.filter((candidate) => !isSameModelPreset(candidate, selection));
      update(next);
    },
    setPresets: (presets) =>
      update(presets === null ? null : presets.map(normalizeModelPresetSelection)),
  };
});

if (typeof window !== "undefined") {
  const unsubscribe = subscribeLocalStorageKey(STORAGE_KEY, () => {
    useModelPresetsStore.setState((state) => ({ presets: readPresets(state.presets) }));
  });
  import.meta.hot?.dispose(unsubscribe);
}
