import { describe, it, expect } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  buildGroups,
  selectProjects,
  defaultView,
  changeMembers,
  runChanges,
  changeState,
  type CenterThread,
} from "./projectCenter.logic";

const members = ["mac:id", "win:id"];
const project = (id: string, links: readonly string[] = []) => ({
  id: ProjectId.make("id"),
  environmentId: EnvironmentId.make(id),
  title: "Shared",
  workspaceRoot: "/" + id,
  createdAt: "2026-11-01",
  updatedAt: "2026-11-01",
  scripts: [],
  defaultModelSelection: null,
  center: { status: "active" as const, tags: ["code", "team"], nextStep: "", members: links },
});
const thread = (id: string, title: string, date: string): CenterThread => ({
  id: ThreadId.make(title),
  projectId: ProjectId.make("id"),
  environmentId: EnvironmentId.make(id),
  title,
  updatedAt: date,
  archivedAt: null,
  branch: null,
  lineage: { rootThreadId: ThreadId.make(title), relationshipToParent: null, parentThreadId: null },
});
const groups = (threads: CenterThread[] = [], hidden = new Set<string>()) =>
  buildGroups([project("mac", members), project("win", members)], threads, hidden);

describe("Project center", () => {
  it("keeps names and local ids scoped unless all devices agree in the same order", () => {
    for (const other of [[], members.toReversed(), ["mac:id", "win:id", "gone:id"]]) {
      const rows = buildGroups([project("mac", members), project("win", other)], [], new Set());
      expect(rows).toHaveLength(2);
      expect(rows[0]?.unresolved).toBe(true);
      expect(rows.every((row) => row.locations.length === 1)).toBe(true);
    }
    expect(groups()).toHaveLength(1);
    expect(buildGroups([project("mac", ["mac:id", "mac:id"])], [], new Set())[0]?.unresolved).toBe(
      true,
    );
  });
  it("does not merge a third party claiming membership in an existing pair", () => {
    const rows = buildGroups(
      [project("rogue", members), project("mac", members), project("win", members)],
      [],
      new Set(),
    );
    expect(rows.map((row) => row.locations.length)).toEqual([1, 2]);
  });
  it("routes older search hits to their exact thread and environment and excludes hidden ones", () => {
    const win = thread("win", "specific", "2026-11-01");
    const list = [thread("mac", "new", "2026-11-03"), thread("win", "other", "2026-11-02"), win];
    const view = { ...defaultView, search: "specific" };
    const row = selectProjects(groups(list), view)[0];
    expect(row?.target.key).toBe("win:id");
    expect(row?.target.latest?.id).toBe(win.id);
    expect(selectProjects(groups(list), { ...view, device: "mac" })).toEqual([]);
    expect(
      selectProjects(
        groups(list, new Set([threadKey({ environmentId: win.environmentId, threadId: win.id })])),
        view,
      ),
    ).toEqual([]);
  });
  it("combines tags with device and status filters and keeps archive separate", () => {
    const rows = groups();
    expect(
      selectProjects(rows, {
        ...defaultView,
        multi: true,
        tags: ["team", "code"],
        device: "win",
      })[0]?.target.key,
    ).toBe("win:id");
    expect(selectProjects(rows, { ...defaultView, tags: ["team", "missing"] })).toHaveLength(0);
    expect(selectProjects(rows, { ...defaultView, status: "paused" })).toHaveLength(0);
    expect(selectProjects(rows, { ...defaultView, archived: true })).toHaveLength(0);
  });
  it("unlinks just the selected member and dissolves groups of one", () => {
    expect(changeMembers(members, "mac:id")).toEqual([[], []]);
    expect(changeMembers([...members, "vps:id"], "vps:id")).toEqual([members, members, []]);
  });
  it("keeps the original display name when another device becomes more active", () => {
    const list = buildGroups(
      [project("mac", members), { ...project("win", members), title: "Local checkout" }],
      [thread("win", "recent", "2026-12-10")],
      new Set(),
    );
    expect(list[0]?.title).toBe("Shared");
    expect(list[0]?.target.key).toBe("win:id");
    expect(selectProjects(list, { ...defaultView, device: "win", search: "Shared" })).toHaveLength(
      1,
    );
  });
  it("preflights every device, then retries only the unfinished suffix", async () => {
    const calls: string[] = [];
    const done = new Set<string>();
    const write = async (key: string) => {
      calls.push(key);
      if (key === "win:id" && calls.length === 2) return false;
      done.add(key);
      return true;
    };
    const keys = [...members, "next"];
    const inspect = (key: string) => (done.has(key) ? ("saved" as const) : ("ready" as const));
    expect(
      await runChanges(keys, (key) => (key === "win:id" ? "conflict" : "ready"), write),
    ).toEqual({ completed: 0, conflict: true });
    expect(calls).toEqual([]);
    const pending = await runChanges(keys, inspect, write);
    expect(pending).toEqual({ completed: 1, conflict: false });
    expect(await runChanges(keys, inspect, write, pending.completed)).toEqual({
      completed: 3,
      conflict: false,
    });
    expect(calls).toEqual(["mac:id", "win:id", "win:id", "next"]);
  });
  it("refuses a stale retry after the first machine clears its link or changes folders", async () => {
    const changes = buildGroups([project("mac"), project("win")], [], new Set()).map((group) => ({
      location: group.target,
      patch: { center: { members } },
    }));
    const writes: string[] = [];
    for (const source of [
      project("mac"),
      { ...project("mac", members), workspaceRoot: "/moved" },
    ]) {
      const result = await runChanges(
        changes,
        (change) => changeState(change, change.location.key === "mac:id" ? source : project("win")),
        async (change) => {
          writes.push(change.location.key);
          return true;
        },
        1,
      );
      expect(result.conflict).toBe(true);
    }
    expect(writes).toEqual([]);
  });
  it("skips writes that succeeded even when the acknowledgment was lost", async () => {
    const changes = groups().flatMap((group) =>
      group.locations.map((location) => ({
        location,
        patch: { title: "Review", center: { status: "paused" as const } },
      })),
    );
    const result = await runChanges(
      changes,
      (change) => {
        const current = change.location.project;
        return changeState(change, {
          ...current,
          title: "Review",
          center: { ...project("mac", members).center, status: "paused" },
        });
      },
      async () => {
        throw new Error("duplicate write");
      },
      1,
    );
    expect(result).toEqual({ completed: 2, conflict: false });
  });
});
