// @effect-diagnostics nodeBuiltinImport:off - These tests exercise native directory and symlink behavior.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { expect, it } from "vite-plus/test";
import { SHARED_GLOBAL_SKILL_TARGET } from "@t3tools/contracts";
import { createSharedSkillLinks } from "./SkillManagerShared.ts";
import {
  createSkillManagerRunner,
  createSkillManager,
  type SkillManagerRunner,
} from "./SkillManager.ts";

function fixture(interrupt = false) {
  let receipt = false;
  let leftover = false;
  let enabled = true;
  let content = "initial";
  let deployed = false;
  let changed = false;
  let shared = false;
  const writes: string[][] = [];
  const target = {
    environmentId: "env",
    platform: "windows" as const,
    machine: "CAMUSZHANG",
    projectId: "t3-project",
    projectPath: "D:/Work/Project",
  };
  const run: SkillManagerRunner["run"] = async (_target, args) => {
    if (args[0] === "skills" && args[1] === "list")
      return [
        {
          id: "skill-id",
          name: "probe",
          description: null,
          path: "D:\\Library\\probe",
          enabled: true,
          tags: [],
          preset_ids: [],
          deployed_to: [],
        },
      ];
    if (args[0] === "projects" && args[1] === "list")
      return [
        {
          id: "infra-project",
          name: "Project",
          path: "D:\\Work\\Project",
          workspace_type: "project",
          supports_skill_toggle: true,
          path_exists: true,
        },
      ];
    if (args[0] === "agents")
      return [
        {
          key: "codex",
          display_name: "Codex",
          skills_dir: "D:\\Users\\me\\.codex\\skills",
          enabled: true,
          installed: true,
        },
      ];
    if (args[0] === "presets") return [];
    if (args[0] === "projects" && args[1] === "show")
      return {
        project: {
          id: "infra-project",
          name: "Project",
          path: "D:\\Work\\Project",
          workspace_type: "project",
          supports_skill_toggle: true,
          path_exists: true,
        },
        agents: [
          {
            key: "codex",
            display_name: "Codex",
            shared_by: shared ? ["codex", "other"] : ["codex"],
            skills_dir: "D:\\Work\\Project\\.codex\\skills",
            enabled: true,
            installed: true,
          },
        ],
        skills: deployed
          ? [
              {
                name: "probe",
                description: null,
                path: enabled
                  ? "D:\\Work\\Project\\.codex\\skills\\probe"
                  : "D:\\Work\\Project\\.codex\\skills-disabled\\probe",
                relative_path: "probe",
                agent: "codex",
                enabled,
                sync_status: changed ? "diverged" : "in_sync",
                center_skill_id: "skill-id",
              },
            ]
          : [],
      };
    const dry = args.includes("--dry-run");
    if (!dry) {
      writes.push([...args]);
      deployed = args[1] === "deploy";
      if (interrupt) throw new Error("connection lost");
    }
    return {
      action: args[1],
      ok: true,
      dry_run: dry,
      project_id: "infra-project",
      project_path: "D:\\Work\\Project",
      agents: ["codex"],
      skills: ["probe"],
      targets: [
        {
          skill: "probe",
          agent: "codex",
          shared_by: ["codex"],
          path: "D:\\Work\\Project\\.codex\\skills\\probe",
          result:
            args[1] === "deploy"
              ? dry
                ? "would_create"
                : "created"
              : dry
                ? "would_remove"
                : "removed",
        },
      ],
    };
  };
  let time = 1000;
  let delay = 0;
  const runner: SkillManagerRunner = {
    gitEvidence: async () => {
      throw new Error("Unexpected Git access");
    },
    digest: async () => {
      time += delay;
      return content;
    },
    physical: async (_target, _path, library) => {
      if (!library && leftover && writes.length > 0) throw new Error("Leftover");
      return library ? "copy:one" : "";
    },
    receipt: async (_key, mode) => {
      if (mode !== "check") receipt = mode === "record";
      return receipt;
    },
    move: async (_target, from, to) => {
      writes.push([from, to]);
      enabled = to.endsWith("skills\\probe");
    },
    identity: async () => ({ machine: "CAMUSZHANG", environmentIds: ["env"] }),
    run,
  };
  const service = createSkillManager(runner, () => time);
  return {
    service,
    runner,
    target,
    writes,
    mutate: () => {
      deployed = true;
      changed = true;
    },
    share: () => {
      shared = true;
    },
    edit: () => {
      content = "changed";
    },
    residue: () => {
      leftover = true;
    },
    deploy: (verified = true) => {
      receipt = verified;
      deployed = true;
    },
    delayRecheck: (ms: number) => {
      delay = ms;
    },
    expire: () => {
      time += 180000;
    },
  };
}
it("binds operations to actual device identity and an exact registered path", async () => {
  const f = fixture();
  expect(
    (await f.service({ kind: "inspect", target: { ...f.target, machine: "another" } })).status,
  ).toBe("error");
  expect(
    (await f.service({ kind: "inspect", target: { ...f.target, environmentId: "another" } }))
      .status,
  ).toBe("error");
  const missing = await f.service({
    kind: "inspect",
    target: { ...f.target, projectPath: "D:/Unregistered" },
  });
  if (missing.status !== "snapshot") throw new Error("No library");
  expect(missing.snapshot.project).toBe(null);
  expect(missing.snapshot.capabilities.deploy).toBe(false);
  const data = await f.service({ kind: "inspect", target: f.target });
  expect(data.status).toBe("snapshot");
  if (data.status === "snapshot") expect(data.snapshot.project?.id).toBe("infra-project");
  expect(f.writes).toEqual([]);
});
it("previews deployment, consumes its ticket once and independently reads the result", async () => {
  const f = fixture();
  const preview = await f.service({
    kind: "preview",
    target: f.target,
    action: "deploy",
    skillId: "skill-id",
    agent: "codex",
  });
  if (preview.status !== "preview") throw new Error("No preview");
  expect(f.writes).toEqual([]);
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("applied");
  expect(f.writes).toEqual([
    ["projects", "deploy", "infra-project", "skill-id", "--agent", "codex"],
  ]);
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("stale");
  const remove = await f.service({
    kind: "preview",
    target: f.target,
    action: "undeploy",
    skillId: "skill-id",
    agent: "codex",
  });
  if (remove.status !== "preview") throw new Error("No removal preview");
  expect((await f.service({ kind: "execute", ticket: remove.ticket })).status).toBe("applied");
  expect(f.writes[1]).toEqual([
    "projects",
    "undeploy",
    "infra-project",
    "skill-id",
    "--agent",
    "codex",
  ]);
});
it("preserves changed and shared copies and rejects expired previews", async () => {
  const f = fixture();
  const request = {
    kind: "preview" as const,
    target: f.target,
    action: "deploy" as const,
    skillId: "skill-id",
    agent: "codex",
  };
  const preview = await f.service(request);
  if (preview.status !== "preview") throw new Error("No preview");
  f.expire();
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("stale");
  f.mutate();
  expect((await f.service({ ...request, action: "undeploy" })).status).toBe("unsupported");
  f.share();
  expect((await f.service(request)).status).toBe("unsupported");
  expect(f.writes).toEqual([]);
});
it("does not repeat a write after an interrupted execution", async () => {
  const f = fixture(true);
  const preview = await f.service({
    kind: "preview",
    target: f.target,
    action: "deploy",
    skillId: "skill-id",
    agent: "codex",
  });
  if (preview.status !== "preview") throw new Error("No preview");
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("uncertain");
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("stale");
  expect(f.writes).toHaveLength(1);
});
it("preserves the same copy across disable and enable, and rejects changed contents", async () => {
  const f = fixture();
  f.deploy();
  const change = async (action: "disable" | "enable", edit = false) => {
    const preview = await f.service({
      kind: "preview",
      action,
      target: f.target,
      agent: "codex",
      skillId: "skill-id",
    });
    if (preview.status !== "preview") throw new Error("Missing toggle preview");
    expect(preview.paths).toHaveLength(2);
    if (edit) f.edit();
    return f.service({ kind: "execute", ticket: preview.ticket });
  };
  expect((await change("disable")).status).toBe("applied");
  expect((await change("enable")).status).toBe("applied");
  expect((await change("disable", true)).status).toBe("stale");
  expect(f.writes).toHaveLength(2);
  expect(f.writes[1]).toEqual(f.writes[0]?.toReversed());
});
it("moves a real local copy without replacing another directory or traversing links", async () => {
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "t3-skill-"),
  );
  try {
    const target = { ...fixture().target, platform: "darwin" as const, projectPath: root };
    const runner = createSkillManagerRunner(root);
    const from = NodePath.join(root, ".codex/skills/probe");
    const to = NodePath.join(root, ".codex/skills-disabled/probe");
    await NodeFSP.mkdir(from, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(from, "SKILL.md"), "probe");
    const hash = await runner.digest(target, [from]);
    await runner.move(target, from, to);
    expect(await runner.digest(target, [to])).toBe(hash);
    expect(await NodeFSP.readFile(NodePath.join(to, "SKILL.md"), "utf8")).toBe("probe");
    await NodeFSP.mkdir(from);
    await expect(runner.digest(target, [from, to])).rejects.toThrow();
    await expect(runner.move(target, to, from)).rejects.toThrow();
    await NodeFSP.rmdir(from);
    await NodeFSP.symlink(to, from);
    await expect(runner.physical(target, from, "")).rejects.toThrow();
    await NodeFSP.unlink(from);
    await NodeFSP.symlink(root, NodePath.join(to, "nested"));
    await expect(runner.physical(target, to, "")).rejects.toThrow();
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
it("offers the central library a registered project but never writes to an unspecified target", async () => {
  const f = fixture();
  const { environmentId, platform, machine } = f.target;
  const target = { environmentId, platform, machine };
  const data = await f.service({ kind: "inspect", target });
  if (data.status !== "snapshot") throw new Error("Missing inventory");
  expect(data.snapshot.capabilities.deploy).toBe(true);
  expect(
    (
      await f.service({
        kind: "preview",
        action: "deploy",
        agent: "codex",
        skillId: "skill-id",
        target,
      })
    ).status,
  ).toBe("unsupported");
  expect(f.writes).toEqual([]);
});
it("moves only the exact absolute Infra library link and leaves its target in place", async () => {
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "t3-link-"),
  );
  try {
    const projectPath = NodePath.join(root, "project");
    const target = { ...fixture().target, platform: "darwin" as const, projectPath };
    const runner = createSkillManagerRunner(root);
    const library = NodePath.join(root, "library", "probe");
    const from = NodePath.join(projectPath, ".codex/skills/probe");
    const to = NodePath.join(projectPath, ".codex/skills-disabled/probe");
    await NodeFSP.mkdir(library, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(library, "SKILL.md"), "original");
    await NodeFSP.mkdir(NodePath.dirname(from), { recursive: true });
    await NodeFSP.symlink(library, from);
    await expect(runner.move(target, from, to, root)).rejects.toThrow();
    await runner.move(target, from, to, library);
    expect(await NodeFSP.readlink(to)).toBe(library);
    await runner.move(target, to, from, library);
    expect(await NodeFSP.readlink(from)).toBe(library);
    expect(await NodeFSP.readFile(NodePath.join(library, "SKILL.md"), "utf8")).toBe("original");
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
it("never treats a matching hash as proof of a deployment", async () => {
  const f = fixture();
  f.deploy(false);
  for (const action of ["undeploy", "disable"] as const) {
    const result = await f.service({
      kind: "preview",
      target: f.target,
      action,
      agent: "codex",
      skillId: "skill-id",
    });
    expect(result.status).toBe("unsupported");
  }
  expect(f.writes).toEqual([]);
});
it("does not accept a disappeared inventory entry when the old directory remains", async () => {
  for (const action of ["undeploy", "disable"] as const) {
    const f = fixture();
    f.deploy();
    const result = await f.service({
      kind: "preview",
      target: f.target,
      action,
      agent: "codex",
      skillId: "skill-id",
    });
    if (result.status !== "preview") throw new Error("Missing preview");
    f.residue();
    expect((await f.service({ kind: "execute", ticket: result.ticket })).status).toBe("uncertain");
  }
});
it("rejects linked project roots and parents, accepts missing parents, and persists copy proof", async () => {
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "t3-check-"),
  );
  try {
    const projectPath = NodePath.join(root, "project");
    await NodeFSP.mkdir(projectPath);
    const target = { ...fixture().target, platform: "darwin" as const, projectPath };
    const runner = createSkillManagerRunner(root);
    const path = NodePath.join(projectPath, ".codex/skills/probe");
    expect(await runner.physical(target, path)).toBe("");
    const elsewhere = NodePath.join(root, "elsewhere");
    await NodeFSP.mkdir(elsewhere);
    const alias = NodePath.join(root, "alias");
    await NodeFSP.symlink(projectPath, alias);
    await expect(
      runner.physical(
        { ...target, projectPath: alias },
        NodePath.join(alias, ".codex/skills/probe"),
      ),
    ).rejects.toThrow();
    for (const part of [".codex", ".codex/skills"]) {
      const dir = NodePath.join(projectPath, part);
      await NodeFSP.symlink(elsewhere, dir);
      await expect(runner.physical(target, path)).rejects.toThrow();
      await expect(runner.physical(target, path, "library")).rejects.toThrow();
      await NodeFSP.unlink(dir);
      await NodeFSP.mkdir(dir);
    }
    await NodeFSP.mkdir(path);
    await expect(runner.physical(target, path)).rejects.toThrow();
    const first = await runner.physical(target, path, "library");
    await NodeFSP.rename(path, path + "-old");
    await NodeFSP.mkdir(path);
    expect(await runner.physical(target, path, "library")).not.toBe(first);
    const key = "a".repeat(64);
    expect(await runner.receipt(key, "check")).toBe(false);
    await runner.receipt(key, "record");
    expect(await createSkillManagerRunner(root).receipt(key, "check")).toBe(true);
    await runner.receipt(key, "forget");
    expect(await runner.receipt(key, "check")).toBe(false);
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

function syncFixture(sameSkills = false) {
  const target = fixture().target;
  const macHead = "a".repeat(40);
  const source = "https://private.invalid/owner/library.git";
  const windows = {
    is_repo: true,
    remote_url: source,
    branch: "main",
    upstream_health: "healthy",
    has_changes: false,
    ahead: 0,
    behind: 1,
  };
  const mac = { ...windows, behind: 0 };
  const refs = { head: "b".repeat(40), upstream: macHead, dirty: false, trailers: [] as string[] };
  const writes: string[] = [];
  let pulled = false;
  let interrupted = false;
  const runner: SkillManagerRunner = {
    identity: async () => ({ machine: target.machine, environmentIds: [target.environmentId] }),
    gitEvidence: async (device) =>
      device.platform === "windows" ? refs : { ...refs, head: macHead, trailers: [] },
    physical: async () => {
      throw new Error("Unexpected project access");
    },
    move: async () => {
      throw new Error("Unexpected project move");
    },
    receipt: async () => {
      throw new Error("Unexpected receipt");
    },
    digest: async () => {
      throw new Error("Unexpected digest");
    },
    run: async (device, args) => {
      const win = device.platform === "windows";
      if (args.join(" ") === "git status") return win ? windows : mac;
      if (args.join(" ") === "repo status") return { skills_dir: win ? "C:\\library" : "/library" };
      if (args.join(" ") === "skills list")
        return win && !sameSkills
          ? pulled
            ? [{ id: "a", name: "shared" }]
            : [{ id: "other", name: "shared" }]
          : [
              { id: "a", name: "shared" },
              { id: "b", name: "still missing" },
            ];
      writes.push(device.platform + " " + args.join(" "));
      if (interrupted) throw new Error("SSH lost");
      pulled = true;
      refs.head = macHead;
      windows.behind = 0;
      return windows;
    },
  };
  const service = createSkillManager(runner);
  const preview = async () => {
    const result = await service({ kind: "syncPreview", target });
    if (result.status !== "syncPreview") throw new Error("Missing sync preview");
    return result;
  };
  return {
    service,
    preview,
    writes,
    windows,
    refs,
    target,
    interrupt: () => {
      interrupted = true;
    },
  };
}
it("previews missing IDs, only runs a confirmed Windows pull, and reports remaining gaps", async () => {
  const f = syncFixture();
  const preview = await f.preview();
  expect(preview.sync.missing.map((skill) => skill.id)).toEqual(["a", "b"]);
  expect(preview.sync.version).toBe("different");
  expect(JSON.stringify(preview)).not.toContain("private.invalid");
  expect(f.writes).toEqual([]);
  const command = { kind: "syncExecute" as const, ticket: preview.ticket! };
  const result = await f.service(command);
  expect(result).toMatchObject({
    status: "syncApplied",
    sync: { version: "same", missing: [{ id: "b", name: "still missing" }] },
  });
  expect((await f.service(command)).status).toBe("stale");
  expect(f.writes).toEqual(["windows git pull"]);
});
it("allows a confirmed pull when both known versions match but the remote may have changed", async () => {
  const f = syncFixture(true);
  f.windows.behind = 0;
  f.refs.head = f.refs.upstream;
  const preview = await f.preview();
  expect(preview.sync).toEqual({ version: "same", missing: [], behind: 0, blocked: null });
  expect(preview.ticket).toBeTruthy();
  expect(f.writes).toEqual([]);
  expect((await f.service({ kind: "syncExecute", ticket: preview.ticket! })).status).toBe(
    "syncApplied",
  );
  expect(f.writes).toEqual(["windows git pull"]);
});
it("rejects unmatched sources, dirty or divergent libraries and unresolved Infra conflicts", async () => {
  for (const [change, reason] of [
    [{ remote_url: "" }, "source"],
    [{ remote_url: "other" }, "source"],
    [{ has_changes: true }, "changes"],
    [{ ahead: 1, behind: 0 }, "ahead"],
    [{ ahead: 1 }, "diverged"],
    [{ upstream_health: "no_upstream" }, "upstream"],
  ] as const) {
    const f = syncFixture();
    Object.assign(f.windows, change);
    expect(await f.preview()).toMatchObject({ ticket: null, sync: { blocked: reason } });
    expect(f.writes).toEqual([]);
  }
  const f = syncFixture();
  f.refs.trailers.push("Skills-Manager-Conflicts: a, b", "Skills-Manager-Resolved: a");
  expect(await f.preview()).toMatchObject({ ticket: null, sync: { blocked: "conflict" } });
  f.refs.trailers.push("Skills-Manager-Resolved: b");
  expect((await f.preview()).ticket).toBeTruthy();
  expect(
    (await f.service({ kind: "syncPreview", target: { ...f.target, platform: "darwin" } })).status,
  ).toBe("unsupported");
});
it("requires a new preview after a version change or an interrupted pull", async () => {
  const f = syncFixture();
  const changed = await f.preview();
  f.refs.head = "c".repeat(40);
  expect((await f.service({ kind: "syncExecute", ticket: changed.ticket! })).status).toBe("stale");
  expect(f.writes).toEqual([]);
  const command = { kind: "syncExecute" as const, ticket: (await f.preview()).ticket! };
  f.interrupt();
  expect((await f.service(command)).status).toBe("uncertain");
  expect((await f.service(command)).status).toBe("stale");
  expect(f.writes).toEqual(["windows git pull"]);
});

it("checks Windows link targets and moves the leaf entry with fixed PowerShell operations", async () => {
  const target = fixture().target;
  const source = "D:/Work/Project/.codex/skills/probe";
  const destination = "D:\\Work\\Project\\.codex\\skills-disabled\\probe";
  const library = "D:/Library/probe";
  const commands: string[] = [];
  let answer: string | boolean = "link";
  const runner = createSkillManagerRunner("unused", "unused", async (_target, script) => {
    commands.push(script);
    return answer;
  });
  expect(await runner.physical(target, source, library)).toBe("link");
  expect(commands[0]).toContain("Junction','SymbolicLink");
  expect(commands[0]).toContain(Buffer.from("D:\\Library\\probe").toString("base64"));
  expect(commands[0]).toContain("$dest.TrimEnd");
  expect(commands[0]).toContain("if(!(Tree $lib))");
  await expect(runner.physical(target, source)).rejects.toThrow();
  answer = "unsafe";
  await expect(runner.physical(target, source, library)).rejects.toThrow();
  answer = true;
  await runner.move(target, source, destination, library, "link");
  expect(commands.at(-1)).toContain("[IO.Directory]::Move($src,$dst)");
  expect(commands.at(-1)).toContain("Slot $src");
  expect(commands.at(-1)).not.toContain("Remove-Item");
  await expect(
    runner.move(target, source, "D:/other/skills-disabled/probe", library, "link"),
  ).rejects.toThrow();
});
it("separates timely Windows confirmation from a slow, bounded read-only recheck", async () => {
  for (const [duration, expected] of [
    [200000, "applied"],
    [600000, "stale"],
  ] as const) {
    const f = fixture();
    const preview = await f.service({
      kind: "preview",
      target: f.target,
      agent: "codex",
      skillId: "skill-id",
      action: "deploy",
    });
    if (preview.status !== "preview") throw new Error("No preview");
    f.delayRecheck(duration);
    const execute = { kind: "execute" as const, ticket: preview.ticket };
    expect((await f.service(execute)).status).toBe(expected);
    expect((await f.service(execute)).status).toBe("stale");
    expect(f.writes).toHaveLength(expected === "applied" ? 1 : 0);
  }
});
it("loads the Windows center in one call and preserves UTF-8, singleton arrays and empty lists", async () => {
  const { environmentId, machine, platform } = fixture().target;
  const target = { environmentId, machine, platform, bindingId: "private-pairing" };
  const calls: string[] = [];
  const payload = {
    machine,
    environmentIds: [environmentId],
    library: [
      {
        id: "probe",
        name: "中文技能 🚀",
        description: null,
        path: "C:/技能/中文",
        enabled: true,
        tags: ["中文"],
        preset_ids: [],
        deployed_to: [],
      },
    ],
    projects: [],
    agents: [],
    presets: [],
  };
  const runner = createSkillManagerRunner("unused", "unused", async (_target, script) => {
    calls.push(script);
    return (
      "\uFEFF" + NodeZlib.gzipSync(Buffer.from(JSON.stringify(payload))).toString("base64") + "\r\n"
    );
  });
  const service = createSkillManager(runner);
  expect(await service({ kind: "inspect", target })).toMatchObject({
    status: "snapshot",
    snapshot: {
      machine,
      projects: [],
      agents: [],
      presets: [],
      library: [{ name: "中文技能 🚀", tags: ["中文"], presetIds: [] }],
    },
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]).not.toContain(target.bindingId);
  expect(calls[0]).toContain("$envId -cne");
  expect(calls[0]).toContain("ConvertTo-Json -InputObject $payload -Depth 8 -Compress");
  expect(calls[0]).toContain("library=@(Read-List skills");
  expect(calls[0]).not.toContain("source_ref");
  expect(
    await service({ kind: "inspect", target: { ...target, environmentId: "unbound" } }),
  ).toMatchObject({ status: "error", code: "identity_mismatch" });
});
it("classifies SSH, identity, CLI and inventory failures without reflecting raw output", async () => {
  const target = fixture().target;
  for (const [response, code] of [
    ["T3_FAILURE:identity_mismatch", "identity_mismatch"],
    ["T3_FAILURE:cli_unavailable", "cli_unavailable"],
    ["T3_FAILURE:inventory_invalid", "inventory_invalid"],
    ["bad payload", "inventory_invalid"],
    [NodeZlib.gzipSync("[]").toString("base64"), "inventory_invalid"],
    [null, "ssh_disconnected"],
  ] as const) {
    const service = createSkillManager(
      createSkillManagerRunner("unused", "unused", async () => {
        if (response === null) throw new Error("sensitive data");
        return response;
      }),
    );
    const result = await service({ kind: "inspect", target });
    expect(result).toMatchObject({ status: "error", code });
    expect(JSON.stringify(result)).not.toContain("sensitive data");
  }
});

it("persists only read-only metadata and requires the exact profile, machine and project", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-cache-"));
  try {
    const { target, runner } = fixture();
    const run = runner.run;
    runner.run = async (device, args) => {
      const data = await run(device, args);
      return args[0] === "skills" && Array.isArray(data)
        ? data.map((row) => ({
            ...row,
            markdown: "secret body",
            source_ref: "private source",
            ticket: "private ticket",
          }))
        : data;
    };
    const open = (stateDir = "one") =>
      createSkillManager(runner, () => 1234, { directory: dir, stateDir });
    const first = open();
    expect((await first({ kind: "cached", target })).status).toBe("miss");
    expect((await first({ kind: "inspect", target })).status).toBe("snapshot");
    const file = NodePath.join(dir, (await NodeFSP.readdir(dir))[0]!);
    const raw = await NodeFSP.readFile(file, "utf8");
    expect(raw).not.toMatch(/secret body|private source|private ticket/);
    expect((await NodeFSP.stat(file)).mode & 0o777).toBe(0o600);
    const altered = JSON.parse(raw);
    altered.entries[0].snapshot.capabilities.deploy = true;
    await NodeFSP.writeFile(file, JSON.stringify(altered));
    const second = open();
    runner.identity = async () => {
      throw new Error("offline");
    };
    expect(await second({ kind: "cached", target })).toMatchObject({
      status: "cached",
      readAt: 1234,
      snapshot: {
        capabilities: { deploy: false, undeploy: false, toggle: false },
        library: [{ name: "probe" }],
      },
    });
    expect((await second({ kind: "inspect", target })).status).toBe("error");
    expect((await second({ kind: "cached", target })).status).toBe("cached");
    for (const change of [
      { bindingId: "new-pairing" },
      { machine: "other" },
      { platform: "darwin" as const },
      { environmentId: "other" },
      { projectId: "other" },
      { projectPath: "D:/Other/Project" },
    ])
      expect((await second({ kind: "cached", target: { ...target, ...change } })).status).toBe(
        "miss",
      );
    expect((await open("two")({ kind: "cached", target })).status).toBe("miss");
    await NodeFSP.writeFile(file, "invalid");
    expect((await open()({ kind: "cached", target })).status).toBe("miss");
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});
it("joins concurrent reads and lets forced refresh supersede older and recent responses", async () => {
  const { target, runner } = fixture();
  let time = 1000;
  let calls = 0;
  const first = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  runner.identity = async () => {
    calls++;
    if (calls === 1) {
      started.resolve();
      await first.promise;
    }
    if (calls === 3) throw new Error("offline");
    return { machine: target.machine, environmentIds: [target.environmentId] };
  };
  const service = createSkillManager(runner, () => time);
  const inspect = { kind: "inspect" as const, target };
  const a = service(inspect);
  const b = service(inspect);
  await started.promise;
  expect(calls).toBe(1);
  expect(await service({ ...inspect, force: true })).toMatchObject({
    status: "snapshot",
    readAt: 1000,
  });
  first.resolve();
  expect((await a).status).toBe("stale");
  expect((await b).status).toBe("stale");
  time += 9000;
  expect(await service(inspect)).toMatchObject({ status: "snapshot", readAt: 1000 });
  expect(calls).toBe(2);
  expect((await service({ ...inspect, force: true })).status).toBe("error");
  expect(await service(inspect)).toMatchObject({ status: "snapshot", readAt: 10000 });
  expect(calls).toBe(4);
  time += 10000;
  expect(await service(inspect)).toMatchObject({ status: "snapshot", readAt: 20000 });
  expect(calls).toBe(5);
});
it("invalidates device inventories and earlier reads for both confirmed and uncertain writes", async () => {
  for (const interrupt of [false, true]) {
    const { runner, target, service } = fixture(interrupt);
    const center = {
      environmentId: target.environmentId,
      machine: target.machine,
      platform: target.platform,
    };
    await service({ kind: "inspect", target: center });
    await service({ kind: "inspect", target });
    const preview = await service({
      kind: "preview",
      target,
      action: "deploy",
      skillId: "skill-id",
      agent: "codex",
    });
    if (preview.status !== "preview") throw new Error("Missing preview");
    const started = Promise.withResolvers<void>();
    const slow = Promise.withResolvers<void>();
    const identity = runner.identity;
    runner.identity = async (device) => {
      if (!device.projectPath) {
        started.resolve();
        await slow.promise;
      }
      return identity(device);
    };
    const old = service({ kind: "inspect", target: center, force: true });
    await started.promise;
    const applied = await service({ kind: "execute", ticket: preview.ticket });
    expect(applied.status).toBe(interrupt ? "uncertain" : "applied");
    slow.resolve();
    expect((await old).status).toBe("stale");
    expect((await service({ kind: "cached", target: center })).status).toBe(
      interrupt ? "miss" : "cached",
    );
    const cached = await service({ kind: "cached", target });
    if (interrupt) expect(cached.status).toBe("miss");
    else
      expect(cached).toMatchObject({
        status: "cached",
        snapshot: { projectSkills: [{ name: "probe" }] },
      });
  }
});
it("keeps concurrent device updates after restart and allows unrelated reads during a write", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-cache-"));
  try {
    const { runner, target } = fixture();
    const other = { environmentId: "mac", machine: "Mac", platform: "darwin" as const };
    const open = () => createSkillManager(runner, () => 2000, { directory, stateDir: "test" });
    const service = open();
    const hold = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    runner.identity = async (device) => ({
      machine: device.machine,
      environmentIds: [device.environmentId],
    });
    await Promise.all(
      [target, other].map((device) => service({ kind: "inspect", target: device })),
    );
    const reload = open();
    for (const device of [target, other])
      expect((await reload({ kind: "cached", target: device })).status).toBe("cached");
    const preview = await service({
      kind: "preview",
      target,
      action: "deploy",
      agent: "codex",
      skillId: "skill-id",
    });
    if (preview.status !== "preview") throw new Error("Missing preview");
    const run = runner.run;
    runner.run = async (device, args) => {
      if (args[1] === "deploy" && !args.includes("--dry-run")) {
        started.resolve();
        await hold.promise;
      }
      return run(device, args);
    };
    const executing = service({ kind: "execute", ticket: preview.ticket });
    await started.promise;
    expect((await service({ kind: "cached", target })).status).toBe("miss");
    expect((await service({ kind: "cached", target: other })).status).toBe("cached");
    hold.resolve();
    expect((await executing).status).toBe("applied");
    expect((await open()({ kind: "cached", target: other })).status).toBe("cached");
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
it("falls back to memory when persistence fails and invalidates a mismatched identity", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-cache-"));
  try {
    const directory = NodePath.join(root, "file");
    await NodeFSP.writeFile(directory, "protected");
    const { target, runner } = fixture();
    const service = createSkillManager(runner, () => 1000, { directory, stateDir: "test" });
    expect((await service({ kind: "inspect", target })).status).toBe("snapshot");
    expect((await service({ kind: "cached", target })).status).toBe("cached");
    runner.identity = async () => ({
      machine: "different",
      environmentIds: [target.environmentId],
    });
    expect(await service({ kind: "inspect", target, force: true })).toMatchObject({
      status: "error",
      code: "identity_mismatch",
    });
    expect((await service({ kind: "cached", target })).status).toBe("miss");
    expect(await NodeFSP.readFile(directory, "utf8")).toBe("protected");
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
it("does not let a previous location repopulate a moved project's cache", async () => {
  const { runner, target, service } = fixture();
  const original = runner.identity;
  const started = Promise.withResolvers<void>();
  const slow = Promise.withResolvers<void>();
  runner.identity = async (device) => {
    if (device.projectPath === target.projectPath) {
      started.resolve();
      await slow.promise;
    }
    return original(device);
  };
  const before = service({ kind: "inspect", target });
  await started.promise;
  const moved = { ...target, projectPath: "D:/Moved/Project" };
  expect((await service({ kind: "inspect", target: moved })).status).toBe("snapshot");
  slow.resolve();
  expect((await before).status).toBe("stale");
  expect((await service({ kind: "cached", target })).status).toBe("miss");
  expect((await service({ kind: "cached", target: moved })).status).toBe("cached");
});

it("does not reuse requests or snapshots across account switches or re-pairings", async () => {
  const { runner, target, service } = fixture();
  const first = { ...target, bindingId: "account-A/one" };
  const second = { ...target, bindingId: "account-B/one" };
  const linked = { ...target, bindingId: "account-B/two" };
  const original = runner.identity;
  const started = Promise.withResolvers<void>();
  const slow = Promise.withResolvers<void>();
  runner.identity = async (device) => {
    if (device.bindingId === first.bindingId) {
      started.resolve();
      await slow.promise;
    }
    return original(device);
  };
  const before = service({ kind: "inspect", target: first });
  await started.promise;
  const switched = service({ kind: "inspect", target: second });
  slow.resolve();
  expect((await before).status).toBe("stale");
  expect(await switched).toMatchObject({ status: "snapshot", snapshot: { target: second } });
  expect((await service({ kind: "cached", target: first })).status).toBe("miss");
  expect((await service({ kind: "cached", target: linked })).status).toBe("miss");
  expect(await service({ kind: "inspect", target: linked })).toMatchObject({
    status: "snapshot",
    snapshot: { target: linked },
  });
  expect((await service({ kind: "cached", target: second })).status).toBe("miss");
  expect((await service({ kind: "cached", target: linked })).status).toBe("cached");
});

function globalFixture() {
  const f = fixture();
  const { machine, environmentId, platform } = f.target;
  const target = { machine, environmentId, platform };
  const runner = f.runner;
  const original = runner.run;
  const state = {
    deployed: false,
    registeredPath: "D:/Users/me/.codex/skills/probe",
    shared: false,
    other: false,
    interrupt: false,
    mismatch: false,
  };
  const writes: string[][] = [];
  const checked: string[] = [];
  runner.physical = async (device, path, library, root) => {
    expect(device.projectPath).toBeUndefined();
    expect(root).toBe("D:\\Users\\me\\.codex\\skills");
    checked.push(path);
    return library ? "link" : "";
  };
  runner.run = async (device, args) => {
    if (args[0] === "agents" && state.shared) {
      const base = await original(device, args);
      if (!Array.isArray(base)) throw new Error("Missing Agents");
      return [...base, { ...base[0], key: "other", skills_dir: "D:/Users/me/.codex/skills" }];
    }
    if (args[0] !== "skills") return original(device, args);
    const skill = {
      id: "skill-id",
      name: "display-name",
      description: null,
      path: "D:/Library/probe",
      enabled: true,
      tags: [],
      preset_ids: [],
      deployed_to: [...(state.deployed ? ["codex"] : []), ...(state.other ? ["other"] : [])],
    };
    if (args[1] === "list") return [skill];
    if (args[1] === "status")
      return {
        ...skill,
        agents: [
          {
            key: "codex",
            deployed: state.deployed,
            target_path: state.deployed ? state.registeredPath : null,
          },
          {
            key: "other",
            deployed: state.other,
            target_path: state.other ? state.registeredPath : null,
          },
        ],
      };
    const dry = args.includes("--dry-run");
    if (!dry) {
      writes.push([...args]);
      if (!state.mismatch) state.deployed = args[1] === "deploy";
      if (state.interrupt) throw new Error("disconnected");
    }
    return {
      action: args[1],
      ok: true,
      dry_run: dry,
      agents: ["codex"],
      skill_count: 1,
      pair_count: 1,
      changed_pairs: 1,
      skills: ["display-name"],
    };
  };
  const request = {
    kind: "globalPreview" as const,
    action: "deploy" as const,
    skillId: "skill-id",
    agent: "codex",
    target,
  };
  return { ...f, target, state, writes, checked, request };
}
it("deploys globally to a single Agent and verifies withdrawal by its registered path", async () => {
  const { service, target, state, request, writes, checked } = globalFixture();
  state.shared = true;
  expect(await service({ kind: "inspect", target })).toMatchObject({
    status: "snapshot",
    snapshot: { capabilities: { global: true } },
  });
  const preview = await service(request);
  if (preview.status !== "globalPreview") throw new Error("Missing preview");
  expect(preview.paths).toEqual(["D:\\Users\\me\\.codex\\skills\\probe"]);
  expect(preview.sharedBy).toEqual(["codex", "other"]);
  expect(writes).toEqual([]);
  const execute = { kind: "execute" as const, ticket: preview.ticket };
  expect(await service(execute)).toMatchObject({
    status: "applied",
    snapshot: { project: null, library: [{ deployedTo: ["codex"] }] },
  });
  expect(await service({ kind: "cached", target })).toMatchObject({
    status: "cached",
    snapshot: { capabilities: { global: false }, library: [{ deployedTo: ["codex"] }] },
  });
  expect((await service(execute)).status).toBe("stale");
  expect((await service(request)).status).toBe("unsupported");
  state.registeredPath = "D:/Users/me/.codex/skills/legacy-name";
  const removal = await service({ ...request, action: "undeploy" });
  if (removal.status !== "globalPreview") throw new Error("Missing removal");
  expect(removal.paths).toEqual([state.registeredPath]);
  expect(await service({ kind: "execute", ticket: removal.ticket })).toMatchObject({
    status: "applied",
    snapshot: { library: [{ deployedTo: [] }] },
  });
  expect(checked.at(-1)).toBe(state.registeredPath);
  expect(writes).toEqual([
    ["skills", "deploy", "skill-id", "--agent", "codex"],
    ["skills", "undeploy", "skill-id", "--agent", "codex"],
  ]);
});

it("shares one local link, protects its source, and keeps a replacement at the destination", async () => {
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "t3-shared-skill-"),
  );
  try {
    const f = globalFixture();
    const target = { ...f.target, platform: "darwin" as const };
    const source = NodePath.join(root, "library", "probe");
    await NodeFSP.mkdir(source, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(source, "SKILL.md"), "skill contents");
    const links = createSharedSkillLinks(
      root,
      async (path) => {
        if (!(await NodeFSP.lstat(path)).isDirectory()) throw new Error("Invalid directory");
      },
      (message) => new Error(message),
    );
    const destination = links.destination(source);
    f.runner.sharedSkillLinks = links;
    f.runner.libraryEntry = async () => "copy:source";
    const run = f.runner.run;
    f.runner.run = async (device, args) => {
      if (args[0] === "repo") return { skills_dir: NodePath.dirname(source) };
      if (args[0] === "skills" && args[1] === "remove" && args.includes("--dry-run"))
        return { ok: true, deleted: 1, dry_run: true, failed: [] };
      const result = await run(device, args);
      if (args[0] === "skills" && args[1] === "list" && Array.isArray(result))
        return result.map((skill) => ({ ...skill, path: source }));
      if (args[0] === "skills" && args[1] === "status") return { ...Object(result), path: source };
      return result;
    };
    const request = { ...f.request, target, agent: SHARED_GLOBAL_SKILL_TARGET };
    async function preview(action: "deploy" | "undeploy") {
      const result = await f.service({ ...request, action });
      if (result.status !== "globalPreview") throw new Error(JSON.stringify(result));
      return { kind: "execute" as const, ticket: result.ticket };
    }
    const deploy = await preview("deploy");
    await expect(NodeFSP.lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await f.service(deploy)).toMatchObject({
      status: "applied",
      snapshot: { library: [{ globallyShared: true, deployedTo: [] }] },
    });
    expect(await NodeFSP.readlink(destination)).toBe(source);
    expect(
      await f.service({ kind: "deletePreview", target, skillId: request.skillId }),
    ).toMatchObject({
      status: "deletePreview",
      ticket: null,
      agents: [SHARED_GLOBAL_SKILL_TARGET],
    });
    const stale = await preview("undeploy");
    await NodeFSP.unlink(destination);
    await NodeFSP.mkdir(destination);
    await NodeFSP.writeFile(NodePath.join(destination, "SKILL.md"), "user copy");
    expect((await f.service(stale)).status).toBe("unsupported");
    expect(await f.service({ kind: "inspect", target, force: true })).toMatchObject({
      status: "snapshot",
      snapshot: { library: [{ globalShareOccupied: true }] },
    });
    expect(await NodeFSP.readFile(NodePath.join(destination, "SKILL.md"), "utf8")).toBe(
      "user copy",
    );
    await NodeFSP.rm(destination, { recursive: true });
    await NodeFSP.symlink(source, destination);
    expect(await f.service(await preview("undeploy"))).toMatchObject({ status: "applied" });
    await expect(NodeFSP.lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await NodeFSP.readFile(NodePath.join(source, "SKILL.md"), "utf8")).toBe(
      "skill contents",
    );
    expect(f.writes).toEqual([]);
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
it("rejects project targets, shared records, outside paths and stale global previews", async () => {
  const f = globalFixture();
  expect(
    (await f.service({ ...f.request, target: { ...f.target, projectPath: "D:/Work/Project" } }))
      .status,
  ).toBe("unsupported");
  const preview = await f.service(f.request);
  if (preview.status !== "globalPreview") throw new Error("Missing preview");
  f.edit();
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("stale");
  f.state.other = true;
  expect((await f.service(f.request)).status).toBe("unsupported");
  f.state.other = false;
  f.state.deployed = true;
  f.state.registeredPath = "D:/Work/Project/.codex/skills/probe";
  expect((await f.service({ ...f.request, action: "undeploy" })).status).toBe("unsupported");
  expect(f.writes).toEqual([]);
});
it("invalidates cached global state on interruption or incomplete readback and never replays it", async () => {
  for (const fault of ["interrupt", "mismatch"] as const) {
    const f = globalFixture();
    await f.service({ kind: "inspect", target: f.target });
    const preview = await f.service(f.request);
    if (preview.status !== "globalPreview") throw new Error("Missing preview");
    f.state[fault] = true;
    const execute = { kind: "execute" as const, ticket: preview.ticket };
    expect((await f.service(execute)).status).toBe("uncertain");
    expect((await f.service(execute)).status).toBe("stale");
    expect((await f.service({ kind: "cached", target: f.target })).status).toBe("miss");
    expect(f.writes).toHaveLength(1);
  }
});
it("preserves global copies, including a link replaced during the confirmation dry run", async () => {
  const f = globalFixture();
  f.state.deployed = true;
  const request = { ...f.request, action: "undeploy" as const };
  const physical = f.runner.physical;
  f.runner.physical = async () => "copy:1:2";
  expect(await f.service(request)).toMatchObject({
    status: "unsupported",
    message: expect.stringContaining("local copy"),
  });
  f.runner.physical = physical;
  const preview = await f.service(request);
  if (preview.status !== "globalPreview") throw new Error("Missing removal");
  const run = f.runner.run;
  f.runner.run = async (device, args) => {
    const result = await run(device, args);
    if (args.includes("--dry-run")) f.runner.physical = async () => "copy:1:2";
    return result;
  };
  expect((await f.service({ kind: "execute", ticket: preview.ticket })).status).toBe("stale");
  expect(f.writes).toEqual([]);
});
it("rejects registered projects above, at or below a global skill while allowing sibling names", async () => {
  const f = globalFixture();
  const run = f.runner.run;
  let path = "";
  f.runner.run = async (device, args) => {
    const result = await run(device, args);
    if (args[0] === "projects" && Array.isArray(result)) return [{ ...result[0], path }];
    return result;
  };
  const destination = f.state.registeredPath;
  for (path of ["D:/Users/me/.codex", destination, destination.toUpperCase() + "/nested"]) {
    for (const action of ["deploy", "undeploy"] as const) {
      f.state.deployed = action === "undeploy";
      expect((await f.service({ ...f.request, action })).status).toBe("unsupported");
    }
  }
  path = destination + "-sibling";
  expect((await f.service({ ...f.request, action: "undeploy" })).status).toBe("globalPreview");
  expect(f.writes).toEqual([]);
});

function deletionFixture() {
  const f = globalFixture();
  const state = { removed: false, residue: false, hiddenAgent: false, count: 1 };
  const original = f.runner.run;
  f.runner.libraryEntry = async () => (state.removed && !state.residue ? "missing" : "copy:1:2");
  f.runner.run = async (device, args) => {
    if (args[0] === "repo") return { skills_dir: "D:\\Library" };
    if (args[1] === "status" && state.hiddenAgent)
      return {
        id: "skill-id",
        name: "display-name",
        path: "D:/Library/probe",
        deployed_to: [],
        agents: [{ key: "unknown", deployed: false, target_path: "D:/other/probe" }],
      };
    if (args[0] === "skills" && args[1] === "list" && state.removed) return [];
    if (args[1] !== "remove") return original(device, args);
    const dry = args.includes("--dry-run");
    if (!dry) {
      f.writes.push([...args]);
      state.removed = true;
    }
    return { ok: true, deleted: state.count, failed: [], dry_run: dry };
  };
  const request = { kind: "deletePreview" as const, target: f.target, skillId: "skill-id" };
  async function preview() {
    const result = await f.service(request);
    if (result.status !== "deletePreview" || !result.ticket)
      throw new Error("Missing deletion preview");
    return { kind: "deleteExecute" as const, ticket: result.ticket };
  }
  return { ...f, request, preview, deletion: state };
}

it("removes just the previewed central skill once and replaces the cached inventory", async () => {
  const f = deletionFixture();
  await f.service({ kind: "inspect", target: f.target });
  const execute = await f.preview();
  expect(f.writes).toEqual([]);
  expect(await f.service(execute)).toMatchObject({ status: "applied", snapshot: { library: [] } });
  expect(await f.service({ kind: "cached", target: f.target })).toMatchObject({
    status: "cached",
    snapshot: { library: [] },
  });
  expect((await f.service(execute)).status).toBe("stale");
  expect(f.writes).toEqual([["skills", "remove", "skill-id", "--yes"]]);
});

it("refuses project deletion, hidden deployments and changes after confirmation", async () => {
  const f = deletionFixture();
  expect(
    (await f.service({ ...f.request, target: { ...f.target, projectId: "project" } })).status,
  ).toBe("unsupported");
  const execute = await f.preview();
  f.deletion.hiddenAgent = true;
  expect(await f.service(f.request)).toMatchObject({
    status: "deletePreview",
    agents: ["unknown"],
    ticket: null,
  });
  expect((await f.service(execute)).status).toBe("stale");
  f.deletion.hiddenAgent = false;
  const edited = await f.preview();
  f.edit();
  expect((await f.service(edited)).status).toBe("stale");
  const expired = await f.preview();
  f.expire();
  expect((await f.service(expired)).status).toBe("stale");
  expect(f.writes).toEqual([]);
});

it("requires a single-skill dry run and physical deletion even when the CLI reports success", async () => {
  const f = deletionFixture();
  f.deletion.count = 2;
  expect((await f.service(f.request)).status).toBe("unsupported");
  f.deletion.count = 1;
  f.deletion.residue = true;
  expect((await f.service(await f.preview())).status).toBe("uncertain");
  expect((await f.service({ kind: "cached", target: f.target })).status).toBe("miss");
});

it("stops if Infra registers a deployment while the skill content is being checked", async () => {
  const f = deletionFixture();
  const execute = await f.preview();
  const digest = f.runner.digest;
  f.runner.digest = async (...args) => {
    const hash = await digest(...args);
    f.state.deployed = true;
    return hash;
  };
  expect((await f.service(execute)).status).toBe("stale");
  expect(f.writes).toEqual([]);
});
