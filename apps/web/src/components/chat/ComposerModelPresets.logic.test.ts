import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities, createModelSelection } from "@t3tools/shared/model";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useModelPresetsStore } from "../../modelPresetsStore";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import {
  deriveAutoModelPresets,
  resolveVisibleModelPresets,
} from "./ComposerModelPresets.logic";

const codexId = ProviderInstanceId.make("codex");
const claudeId = ProviderInstanceId.make("claude");

const codexModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "gpt-5.4",
    name: "GPT-5.4",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning effort",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
            { id: "xhigh", label: "Extra High" },
          ],
        },
      ],
    }),
  },
  {
    slug: "gpt-5.4-mini",
    name: "GPT-5.4 Mini",
    isCustom: false,
    capabilities: createModelCapabilities({ optionDescriptors: [] }),
  },
];

const claudeModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          role: "reasoning",
          currentValue: "high",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High", isDefault: true },
          ],
        },
      ],
    }),
  },
];

const entries = deriveProviderInstanceEntries([
  {
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: codexModels,
    slashCommands: [],
    skills: [],
  },
  {
    instanceId: claudeId,
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: claudeModels,
    slashCommands: [],
    skills: [],
  },
]);

const modelOptionsByInstance = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

describe("ComposerModelPresets.logic", () => {
  beforeEach(() => {
    useModelPresetsStore.getState().setPresets(null);
  });

  it("derives up to 3 representative reasoning presets when there are fewer than 2 favorites", () => {
    const auto = deriveAutoModelPresets({
      favorites: [],
      instanceEntries: entries,
      modelOptionsByInstance,
      stickyOptionsByModelByProvider: {},
      activeSelection: createModelSelection(codexId, "gpt-5.4"),
    });

    expect(auto.map((item) => item.options?.[0]?.value)).toEqual(["low", "medium", "xhigh"]);
  });

  it("prefers starred favorites paired with sticky options when >= 2 favorites exist", () => {
    const auto = deriveAutoModelPresets({
      favorites: [
        { provider: codexId, model: "gpt-5.4" },
        { provider: claudeId, model: "claude-sonnet-4-6" },
      ],
      instanceEntries: entries,
      modelOptionsByInstance,
      stickyOptionsByModelByProvider: {
        [codexId]: { "gpt-5.4": [{ id: "reasoningEffort", value: "high" }] },
        [claudeId]: { "claude-sonnet-4-6": [{ id: "effort", value: "low" }] },
      },
      activeSelection: createModelSelection(codexId, "gpt-5.4"),
    });

    expect(auto).toEqual([
      {
        instanceId: codexId,
        model: "gpt-5.4",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      {
        instanceId: claudeId,
        model: "claude-sonnet-4-6",
        options: [{ id: "effort", value: "low" }],
      },
    ]);
  });

  it("marks the matching preset active even when default options are omitted on the active selection", () => {
    const presets = [
      createModelSelection(codexId, "gpt-5.4", [{ id: "reasoningEffort", value: "low" }]),
      createModelSelection(codexId, "gpt-5.4", [{ id: "reasoningEffort", value: "medium" }]),
    ];

    const resolved = resolveVisibleModelPresets({
      presets,
      instanceEntries: entries,
      modelOptionsByInstance,
      activeSelection: createModelSelection(codexId, "gpt-5.4"),
    });

    expect(resolved.map((item) => [item.effortLabel, item.isActive])).toEqual([
      ["Low", false],
      ["Medium", true],
    ]);
  });

  it("seeds from auto presets when toggling or removing from untouched store", () => {
    const seed = [
      createModelSelection(codexId, "gpt-5.4", [{ id: "reasoningEffort", value: "low" }]),
      createModelSelection(codexId, "gpt-5.4", [{ id: "reasoningEffort", value: "high" }]),
    ];
    useModelPresetsStore
      .getState()
      .removePreset(
        createModelSelection(codexId, "gpt-5.4", [{ id: "reasoningEffort", value: "low" }]),
        seed,
      );
    expect(useModelPresetsStore.getState().presets).toEqual([seed[1]]);

    useModelPresetsStore
      .getState()
      .togglePreset(
        createModelSelection(claudeId, "claude-sonnet-4-6", [{ id: "effort", value: "high" }]),
      );
    expect(useModelPresetsStore.getState().presets).toHaveLength(2);
  });
});
