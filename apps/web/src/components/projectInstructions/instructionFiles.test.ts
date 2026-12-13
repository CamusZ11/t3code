import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { saveInstructions, type InstructionFile } from "./instructionFiles";

const { read, write, grant, unsaved } = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  grant: vi.fn(),
  unsaved: vi.fn(),
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  executeAtomQuery: read,
  runAtomCommand: write,
}));
vi.mock("~/rpc/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("~/state/projects", () => ({ projectEnvironment: { writeFile: {} } }));
vi.mock("~/state/session", () => ({ readEnvironmentScope: grant }));
vi.mock("../files/projectFilesQueryState", () => ({
  getProjectFileQueryAtom: (environmentId: string, cwd: string, path: string) => ({
    environmentId,
    cwd,
    path,
  }),
  getUnsavedProjectFileQueryData: unsaved,
}));

const environmentId = EnvironmentId.make("windows");
const cwd = "D:\\Work\\Same";
const file: InstructionFile = { relativePath: "AGENT.md", original: "old", contents: "new" };
const disk = (contents: string | null, readOnly = false) =>
  AsyncResult.success({
    contents: contents ?? "",
    exists: contents !== null,
    readOnly,
    truncated: false,
  });

it("checks for a new plural file, writes the selected singular file and verifies the resulting contents", async () => {
  grant.mockReturnValue(true);
  read
    .mockResolvedValueOnce(disk(null))
    .mockResolvedValueOnce(disk("old"))
    .mockResolvedValueOnce(disk("new"));
  write.mockResolvedValue(AsyncResult.success({ relativePath: file.relativePath }));
  expect(await saveInstructions(environmentId, cwd, file)).toBe("saved");
  expect(read.mock.calls.map((call) => call[1].path)).toEqual([
    "AGENTS.md",
    "AGENT.md",
    "AGENT.md",
  ]);
  expect(write.mock.calls[0]?.[2]).toEqual({
    environmentId,
    input: { cwd, relativePath: "AGENT.md", contents: "new" },
  });
  read
    .mockResolvedValueOnce(disk(null))
    .mockResolvedValueOnce(disk("old"))
    .mockResolvedValueOnce(disk("different"));
  expect(await saveInstructions(environmentId, cwd, file)).toBe("failed");
});

it("does not overwrite new, externally changed, read-only or unsaved instruction files", async () => {
  write.mockClear();
  grant.mockReturnValue(true);
  read.mockResolvedValueOnce(disk("created elsewhere"));
  expect(await saveInstructions(environmentId, cwd, file)).toBe("conflict");
  const plural = { ...file, relativePath: "AGENTS.md" as const };
  read.mockResolvedValueOnce(disk("created elsewhere"));
  expect(await saveInstructions(environmentId, cwd, { ...plural, original: null })).toBe(
    "conflict",
  );
  read.mockResolvedValueOnce(disk("changed"));
  expect(await saveInstructions(environmentId, cwd, plural)).toBe("conflict");
  read.mockResolvedValueOnce(disk("old", true));
  expect(await saveInstructions(environmentId, cwd, plural)).toBe("failed");
  read.mockResolvedValueOnce(disk("old"));
  unsaved.mockReturnValueOnce({ contents: "draft" });
  expect(await saveInstructions(environmentId, cwd, plural)).toBe("conflict");
  expect(write).not.toHaveBeenCalled();
});
