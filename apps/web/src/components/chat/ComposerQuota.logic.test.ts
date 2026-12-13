import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { resolveComposerQuota } from "./ComposerQuota.logic";

const checkedAt = "2026-12-05T10:00:00.000Z";

function provider(
  driver: "codex" | "antigravity",
  instanceId: string,
  usageLimits: NonNullable<ServerProvider["usageLimits"]>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

it("reads the selected Codex account's weekly window without borrowing quota from another account", () => {
  const primary = provider("codex", "codex", {
    checkedAt,
    windows: [{ id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 32 }],
  });
  const work = provider("codex", "codex-work", {
    checkedAt,
    windows: [{ id: "primary", kind: "monthly", label: "Monthly", usedPercent: 60 }],
  });

  expect(resolveComposerQuota([work, primary], undefined, "codex")?.periods).toMatchObject([
    { period: "weekly", left: 68 },
  ]);
  expect(resolveComposerQuota([work, primary], work.instanceId, "codex")?.periods).toMatchObject([
    { period: "weekly", left: null },
  ]);
});

it("prefers Gemini Antigravity buckets within each period and retains individual buckets", () => {
  const agy = provider("antigravity", "antigravity", {
    checkedAt,
    windows: [
      { id: "3p-weekly", kind: "weekly", label: "Claude and GPT models · Weekly", usedPercent: 65 },
      { id: "gemini-weekly", kind: "weekly", label: "Gemini Models · Weekly", usedPercent: 37 },
      {
        id: "3p-5h",
        kind: "session",
        label: "Claude and GPT models · 5-hour",
        usedPercent: 100,
        windowDurationMins: 300,
      },
      {
        id: "gemini-5h",
        kind: "session",
        label: "Gemini Models · 5-hour",
        usedPercent: 29,
        windowDurationMins: 300,
      },
      { id: "1h", kind: "session", label: "1-hour", usedPercent: 100, windowDurationMins: 60 },
    ],
  });

  expect(resolveComposerQuota([agy], undefined, "antigravity")?.periods).toEqual([
    {
      period: "session",
      left: 71,
      buckets: [
        { id: "gemini-5h", label: "Gemini Models · 5-hour", left: 71 },
        { id: "3p-5h", label: "Claude and GPT models · 5-hour", left: 0 },
      ],
    },
    {
      period: "weekly",
      left: 63,
      buckets: [
        { id: "gemini-weekly", label: "Gemini Models · Weekly", left: 63 },
        { id: "3p-weekly", label: "Claude and GPT models · Weekly", left: 35 },
      ],
    },
  ]);
});

it("falls back to non-Gemini Antigravity buckets when no Gemini bucket is reported", () => {
  const agy = provider("antigravity", "antigravity", {
    checkedAt,
    windows: [
      { id: "3p-weekly", kind: "weekly", label: "Claude and GPT models · Weekly", usedPercent: 65 },
    ],
  });

  expect(resolveComposerQuota([agy], undefined, "antigravity")?.periods).toEqual([
    { period: "session", left: null, buckets: [] },
    {
      period: "weekly",
      left: 35,
      buckets: [{ id: "3p-weekly", label: "Claude and GPT models · Weekly", left: 35 }],
    },
  ]);
});
