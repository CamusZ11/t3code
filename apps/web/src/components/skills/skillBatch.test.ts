import type { SkillManagerSnapshot } from "@t3tools/contracts";
import { it, expect } from "vite-plus/test";
import { planBatch, runBatch } from "./skillBatch.logic";
const target = {
  environmentId: "win",
  machine: "PC",
  platform: "windows",
  bindingId: "win-1",
} as const;
const data: SkillManagerSnapshot = {
  target,
  machine: "PC",
  project: null,
  projects: [],
  projectSkills: [],
  presets: [],
  capabilities: { deploy: true, undeploy: false, toggle: false, global: true },
  library: [
    {
      id: "id",
      name: "Demo",
      path: "C:/Library/demo",
      description: null,
      tags: [],
      presetIds: ["p"],
      enabled: true,
      deployedTo: [],
    },
  ],
  agents: ["one", "two", "third"].map((key, i) => ({
    key,
    name: key,
    skillsDir: i === 0 ? "C:/Shared" : i === 1 ? "c:\\shared" : "C:/Other",
    installed: true,
    enabled: true,
    sharedBy: i < 2 ? ["one", "two"] : ["third"],
  })),
};
const selection = { action: "deploy" as const, skills: ["id"], agents: ["one", "two", "third"] };
it("blocks two writes to a shared folder but keeps independent targets", () => {
  const rows = planBatch(data, data, selection);
  expect(rows.map((r) => r.state)).toEqual(["conflict", "conflict", "ready"]);
  expect(rows[0]?.shared).toEqual(["one", "two"]);
  expect(planBatch(data, data, { ...selection, agents: ["one"] })[0]?.state).toBe("ready");
  expect(
    planBatch(data, data, { ...selection, action: "undeploy" }).every((r) => r.state === "skip"),
  ).toBe(true);
});
it("rejects stale skill identities and shared destinations already used by another agent", () => {
  const changed = {
    ...data,
    library: data.library.map((skill) => ({ ...skill, path: "C:/Unexpected/demo" })),
  };
  expect(planBatch(data, changed, selection).every((row) => row.state === "conflict")).toBe(true);
  const deployed = {
    ...data,
    library: data.library.map((skill) => ({ ...skill, deployedTo: ["one"] })),
  };
  expect(planBatch(deployed, deployed, selection).map((row) => row.state)).toEqual([
    "skip",
    "conflict",
    "ready",
  ]);
});
it("does not apply a mismatched path, even to an independent agent", async () => {
  const rows = planBatch(data, data, { ...selection, agents: ["third"] });
  const calls: string[] = [];
  const result = await runBatch({
    rows,
    initial: data,
    signal: new AbortController().signal,
    onRows: () => {},
    onRead: () => {},
    bridge: async (req) => {
      calls.push(req.kind);
      if (req.kind === "inspect") return { status: "snapshot", snapshot: data };
      if (req.kind === "globalPreview")
        return {
          status: "globalPreview",
          action: "deploy",
          ticket: "bad",
          agent: "third",
          skill: "Demo",
          sharedBy: ["third"],
          paths: ["D:/Wrong/demo"],
          expiresAt: 4102444800000,
        };
      throw new Error("Unexpected write");
    },
  });
  expect(calls).toEqual(["inspect", "globalPreview"]);
  expect(result?.[0]?.state).toBe("conflict");
});

it.each(["expired", "renamed", "aborted", "uncertain", "preset"] as const)(
  "stops remaining removals after a %s check",
  async (variant) => {
    const initial = {
      ...data,
      presets: [{ id: "p", name: "Monthly", skillCount: 1 }],
      library: data.library.map((skill) => ({ ...skill, deployedTo: ["third", "one"] })),
    };
    const rows = planBatch(initial, initial, {
      action: "undeploy",
      skills: ["id"],
      agents: ["third", "one"],
      presets: ["p"],
    });
    const calls: string[] = [];
    const controller = new AbortController();
    const attempt = runBatch({
      initial,
      rows,
      presets: ["p"],
      signal: controller.signal,
      onRead: () => {},
      onRows: () => {},
      bridge: async (req) => {
        calls.push(req.kind);
        if (req.kind === "inspect")
          return {
            status: "snapshot",
            snapshot:
              variant === "preset"
                ? {
                    ...initial,
                    library: [...initial.library, { ...initial.library[0]!, id: "new" }],
                  }
                : initial,
          };
        if (req.kind === "globalPreview") {
          if (variant === "aborted") controller.abort();
          return {
            status: "globalPreview",
            action: "undeploy",
            agent: "third",
            skill: "Demo",
            sharedBy: ["third"],
            ticket: "t",
            expiresAt: variant === "expired" ? 1 : 4102444800000,
            paths: [variant === "renamed" ? "C:/Other/alias" : "C:/Other/demo"],
          };
        }
        return { status: "uncertain", message: "Unknown" };
      },
    });
    if (variant === "uncertain") {
      await expect(attempt).rejects.toThrow();
      expect(calls).toEqual(["inspect", "globalPreview", "execute"]);
    } else {
      const result = await attempt;
      if (variant !== "aborted")
        expect(result?.map((r) => r.state)).toEqual(["conflict", "notRun"]);
      expect(calls).toEqual(variant === "preset" ? ["inspect"] : ["inspect", "globalPreview"]);
    }
  },
);
