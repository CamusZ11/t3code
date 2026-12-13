// @effect-diagnostics nodeBuiltinImport:off - Exercise the actual local file and receipt adapters in an isolated project.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createCopyFiles } from "./SkillManagerCopy.ts";
import { expect, it } from "vite-plus/test";
import { createSkillManager, createSkillManagerRunner } from "./SkillManager.ts";

async function fixture() {
  const root = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "t3-copy-"),
  );
  const projectPath = NodePath.join(root, "project");
  const library = NodePath.join(root, "central/probe");
  const dir = NodePath.join(projectPath, ".codex/skills");
  const copy = NodePath.join(dir, "probe");
  const target = {
    platform: "darwin" as const,
    machine: NodeOS.hostname(),
    environmentId: "env",
    projectPath,
  };
  await NodeFSP.writeFile(NodePath.join(root, "environment-id"), target.environmentId);
  await NodeFSP.mkdir(dir, { recursive: true });
  await NodeFSP.mkdir(library, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(library, "SKILL.md"), "initial");
  await NodeFSP.writeFile(NodePath.join(library, "old.txt"), "old");
  const project = {
    id: "p",
    path: projectPath,
    name: "project",
    path_exists: true,
    workspace_type: "project",
    supports_skill_toggle: true,
  };
  const agent = {
    key: "codex",
    display_name: "Codex",
    skills_dir: dir,
    shared_by: ["codex"],
    enabled: true,
    installed: true,
  };
  const skill = {
    id: "s",
    name: "probe",
    path: library,
    enabled: true,
    tags: [],
    description: null,
    preset_ids: [],
    deployed_to: [],
  };
  const runner = createSkillManagerRunner(root);
  delete runner.runMany;
  let enabled = true;
  const destination = () =>
    enabled ? copy : NodePath.join(projectPath, ".codex/skills-disabled/probe");
  runner.run = async (_target, args) => {
    if (args[0] === "skills") return [skill];
    if (args[0] === "agents") return [agent];
    if (args[0] === "presets") return [];
    if (args[1] === "list") return [project];
    if (args[1] === "show") {
      const path = destination();
      const deployed = await NodeFSP.lstat(path).then(
        () => true,
        () => false,
      );
      return {
        project,
        agents: [agent],
        skills: deployed
          ? [
              {
                name: "probe",
                description: null,
                path,
                relative_path: "probe",
                agent: "codex",
                enabled,
                center_skill_id: "s",
                sync_status: await runner.digest(target, [library, path]).then(
                  () => "in_sync",
                  () => "diverged",
                ),
              },
            ]
          : [],
      };
    }
    if (args[1] !== "deploy") throw new Error("Unexpected CLI mutation");
    const dry = args.includes("--dry-run");
    if (!dry) await NodeFSP.cp(library, copy, { recursive: true });
    return {
      ok: true,
      action: "deploy",
      dry_run: dry,
      project_id: "p",
      project_path: projectPath,
      agents: ["codex"],
      skills: ["probe"],
      targets: [
        {
          skill: "probe",
          agent: "codex",
          shared_by: ["codex"],
          path: copy,
          result: dry ? "would_create" : "created",
        },
      ],
    };
  };
  let time = 0;
  const service = createSkillManager(runner, () => time);
  const selection = { target, agent: "codex", skillId: "s" };
  const preview = () => service({ kind: "copyPreview", ...selection });
  const ticket = async () => {
    const result = await preview();
    if (result.status !== "copyPreview" || !result.ticket) throw new Error(JSON.stringify(result));
    return result.ticket;
  };
  return {
    [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }),
    target,
    copy,
    library,
    agent,
    runner,
    preview,
    ticket,
    destination,
    expire: () => {
      time += 60000;
    },
    execute: (ticket: string) => service({ kind: "copyExecute", ticket }),
    deploy: async () => {
      const planned = await service({ kind: "preview", action: "deploy", ...selection });
      if (planned.status !== "preview") throw new Error(JSON.stringify(planned));
      expect((await service({ kind: "execute", ticket: planned.ticket })).status).toBe("applied");
    },
    disable: async () => {
      enabled = false;
      await NodeFSP.mkdir(NodePath.dirname(destination()));
      await NodeFSP.rename(copy, destination());
    },
    edit: async () => {
      await NodeFSP.writeFile(NodePath.join(library, "SKILL.md"), "changed");
      await NodeFSP.rm(NodePath.join(library, "old.txt"));
      await NodeFSP.mkdir(NodePath.join(library, "docs"));
      await NodeFSP.writeFile(NodePath.join(library, "docs/new.txt"), "new");
    },
  };
}
it("previews only relative file changes and updates a disabled copy with a fresh receipt", async () => {
  await using f = await fixture();
  await f.deploy();
  await f.disable();
  await f.edit();
  expect(await f.preview()).toMatchObject({
    status: "copyPreview",
    blocked: null,
    modified: ["SKILL.md"],
    added: ["docs/new.txt"],
    removed: ["old.txt"],
    path: f.destination(),
  });
  const ticket = await f.ticket();
  expect((await f.execute(ticket)).status).toBe("applied");
  expect((await f.execute(ticket)).status).toBe("stale");
  expect(await f.preview()).toMatchObject({ blocked: "current", ticket: null });
  expect(await NodeFSP.readFile(NodePath.join(f.destination(), "docs/new.txt"), "utf8")).toBe(
    "new",
  );
  await expect(NodeFSP.lstat(f.copy)).rejects.toThrow();
  await NodeFSP.writeFile(NodePath.join(f.library, "SKILL.md"), "next");
  expect((await f.execute(await f.ticket())).status).toBe("applied");
});
it("revokes stale tickets and refuses local edits, links and shared directories", async () => {
  await using f = await fixture();
  await f.deploy();
  await f.edit();
  const expired = await f.ticket();
  f.expire();
  expect((await f.execute(expired)).status).toBe("stale");
  const ticket = await f.ticket();
  await NodeFSP.writeFile(NodePath.join(f.library, "SKILL.md"), "newer");
  expect((await f.execute(ticket)).status).toBe("stale");
  const next = await f.ticket();
  await NodeFSP.writeFile(NodePath.join(f.copy, "old.txt"), "mine");
  expect((await f.execute(next)).status).toBe("stale");
  expect(await f.preview()).toMatchObject({ blocked: "modified", ticket: null });
  expect(await NodeFSP.readFile(NodePath.join(f.copy, "old.txt"), "utf8")).toBe("mine");
  await NodeFSP.symlink(f.library, NodePath.join(f.copy, "link"));
  expect((await f.preview()).status).toBe("unsupported");
  f.agent.shared_by.push("other");
  await NodeFSP.unlink(NodePath.join(f.copy, "link"));
  expect((await f.preview()).status).toBe("unsupported");
});
it("never promotes manually placed files or a legacy receipt to a writable copy", async () => {
  await using f = await fixture();
  const receipt = f.runner.receipt;
  f.runner.receipt = (key, mode) => receipt(key, mode);
  await f.deploy();
  await f.edit();
  expect(await f.preview()).toMatchObject({ blocked: "baseline", ticket: null });
  await NodeFSP.rename(f.copy, f.copy + "-old");
  await NodeFSP.cp(f.copy + "-old", f.copy, { recursive: true });
  expect(await f.preview()).toMatchObject({ blocked: "unverified", ticket: null });
  await NodeFSP.rename(f.copy, f.copy + "-other");
  await NodeFSP.symlink(f.library, f.copy);
  expect(await f.preview()).toMatchObject({ blocked: "link", ticket: null });
});

it("restores the original directory if activation fails and does not reuse the attempt", async () => {
  await using f = await fixture();
  await f.deploy();
  await f.edit();
  const ticket = await f.ticket();
  let interrupted = false;
  f.runner.copyFiles = createCopyFiles(
    f.runner.physical,
    async (path, absent) => {
      if (path === f.copy && absent && !interrupted) {
        interrupted = true;
        throw new Error("Unable to activate staged copy");
      }
    },
    async () => {
      throw new Error("Unexpected Windows connection");
    },
    (value) => value,
    (value) => value,
  );
  expect((await f.execute(ticket)).status).toBe("uncertain");
  expect(interrupted).toBe(true);
  expect(await NodeFSP.readFile(NodePath.join(f.copy, "old.txt"), "utf8")).toBe("old");
  expect((await f.execute(ticket)).status).toBe("stale");
  expect(await f.preview()).toMatchObject({ blocked: null });
});

it("stops on a last-minute change before replacing any files", async () => {
  await using f = await fixture();
  await f.deploy();
  await f.edit();
  const ticket = await f.ticket();
  const copyFiles = f.runner.copyFiles!;
  f.runner.copyFiles = async (target, library, path, expected) => {
    if (expected) await NodeFSP.writeFile(NodePath.join(f.copy, "old.txt"), "late edit");
    return copyFiles(target, library, path, expected);
  };
  expect((await f.execute(ticket)).status).toBe("uncertain");
  expect(await NodeFSP.readFile(NodePath.join(f.copy, "old.txt"), "utf8")).toBe("late edit");
});

it("accepts only relative Windows manifest entries and keeps the selected device guard on writes", async () => {
  const device = {
    platform: "windows" as const,
    environmentId: "env",
    machine: "Test",
    projectPath: "D:/work",
  };
  const library = "D:/central/probe";
  const copy = "D:/work/.codex/skills/probe";
  const source = { digest: "1".repeat(64), files: [{ name: "SKILL.md", hash: "2".repeat(64) }] };
  const destination = {
    digest: "3".repeat(64),
    files: [{ name: "SKILL.md", hash: "4".repeat(64) }],
  };
  const scripts: string[] = [];
  const runner = createSkillManagerRunner("unused", undefined, async (_target, script) => {
    scripts.push(script);
    if (script.includes("::Delete(")) return true;
    return { source, destination: script.includes("::Move(") ? source : destination };
  });
  const files = runner.copyFiles!;
  expect(await files(device, library, copy)).toEqual({ source, destination });
  const result = await files(device, library, copy, {
    proof: "copy:1:2",
    source: source.digest,
    destination: destination.digest,
  });
  expect(result).toMatchObject({ source, destination: source });
  expect(scripts[1]).not.toContain("::Delete(");
  await result.releaseBackup?.();
  expect(scripts[2]).toContain("::Delete(");
  expect(scripts[0]).not.toContain("::Move(");
  expect(scripts[1]).toContain("identity_mismatch");
  expect(scripts[1]).toContain("Guard $backup");
  destination.files.push({ name: "../outside", hash: "5".repeat(64) });
  await expect(files(device, library, copy)).rejects.toThrow();
  await expect(files(device, library, "D:/work/../other/probe")).rejects.toThrow();
  expect(scripts).toHaveLength(4);
});

it("preserves the original outside discovery if the connection fails at readback", async () => {
  await using f = await fixture();
  await f.deploy();
  await f.edit();
  const ticket = await f.ticket();
  const copyFiles = f.runner.copyFiles!;
  f.runner.copyFiles = async (target, library, path, expected) => {
    const result = await copyFiles(target, library, path, expected);
    if (expected)
      f.runner.identity = async () => {
        throw new Error("connection lost");
      };
    return result;
  };
  expect((await f.execute(ticket)).status).toBe("uncertain");
  const parent = NodePath.dirname(NodePath.dirname(f.copy));
  const backup = (await NodeFSP.readdir(parent)).find((name) => name.startsWith(".t3-copy-"));
  if (!backup) throw new Error("Missing recovery directory");
  expect(await NodeFSP.readFile(NodePath.join(parent, backup, "original/old.txt"), "utf8")).toBe(
    "old",
  );
  expect(await NodeFSP.readFile(NodePath.join(f.copy, "SKILL.md"), "utf8")).toBe("changed");
});
