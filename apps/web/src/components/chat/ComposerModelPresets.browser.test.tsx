import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities, createModelSelection } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { useModelPresetsStore } from "../../modelPresetsStore";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ComposerEffortColumn, ComposerPickerFooter } from "./ComposerModelEffort";
import { ComposerModelPresetBar, useComposerModelPresets } from "./ComposerModelPresets";
import { ProviderModelPicker } from "./ProviderModelPicker";
import type { TraitsSelectionInput } from "./TraitsPicker";
import { resolveRuntimeModeOption } from "./runtimeModeConfig";
import { useMessages } from "gt-react";
import { ENVIRONMENT_ID } from "../../../test/fakeEnvironment";

const codexId = ProviderInstanceId.make("codex");
const models: ReadonlyArray<ServerProviderModel> = [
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
    models,
    slashCommands: [],
    skills: [],
  },
]);

function PresetHarness() {
  const messages = useMessages();
  const [selection, setSelection] = useState<ModelSelection>(
    createModelSelection(codexId, "gpt-5.4", [{ id: "reasoningEffort", value: "medium" }]),
  );
  const modelOptionsByInstance = new Map(entries.map((entry) => [entry.instanceId, entry.models]));
  const presets = useComposerModelPresets({
    environmentId: ENVIRONMENT_ID,
    instanceEntries: entries,
    modelOptionsByInstance,
    activeSelection: selection,
  });
  const traits: TraitsSelectionInput = {
    provider: ProviderDriverKind.make("codex"),
    instanceId: codexId,
    models,
    model: selection.model,
    modelOptions: selection.options,
    onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => {
      setSelection(createModelSelection(codexId, selection.model, next));
    },
  };
  return (
    <div>
      <output aria-label="Active selection">
        {`${selection.model}:${String(selection.options?.[0]?.value ?? "default")}`}
      </output>
      <ComposerModelPresetBar
        presets={presets}
        onApplyPreset={(next) => setSelection(next)}
      />
      <ProviderModelPicker
        environmentId={ENVIRONMENT_ID}
        activeInstanceId={codexId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(instanceId, model) =>
          setSelection(createModelSelection(instanceId, model))
        }
        effortColumn={<ComposerEffortColumn traits={traits} />}
        footer={
          <ComposerPickerFooter
            traits={traits}
            seedPresets={presets.seedPresets}
            runtimeMode="full-access"
            runtimeModeOptions={[resolveRuntimeModeOption("full-access", messages)]}
            onRuntimeModeChange={() => {}}
          />
        }
      />
    </div>
  );
}

it("applies a model and effort preset in one click and supports pinning and removing", async () => {
  window.localStorage.clear();
  useModelPresetsStore.getState().setPresets(null);
  using _resetPresets = {
    [Symbol.dispose]: () => {
      window.localStorage.clear();
      useModelPresetsStore.getState().setPresets(null);
    },
  };
  await using screen = await render(<PresetHarness />);
  const output = screen.getByRole("status", { name: "Active selection" });
  await expect.element(output).toHaveTextContent("gpt-5.4:medium");

  const highPreset = screen.getByRole("button", { name: "Preset: GPT-5.4 · High" });
  await expect.element(highPreset).toBeVisible();
  await userEvent.click(highPreset);
  await expect.element(output).toHaveTextContent("gpt-5.4:high");
  await expect.element(highPreset).toHaveAttribute("aria-pressed", "true");

  // Pinning / unpinning inside the picker footer updates the preset bar immediately.
  await userEvent.click(screen.getByRole("button", { name: "Choose model" }));
  const pinButton = page.getByRole("button", { name: "Unpin preset" });
  await expect.element(pinButton).toBeVisible();
  await userEvent.click(pinButton);
  await expect.element(highPreset).not.toBeInTheDocument();

  await userEvent.click(page.getByRole("button", { name: "Pin preset" }));
  await expect.element(highPreset).toBeVisible();
});
