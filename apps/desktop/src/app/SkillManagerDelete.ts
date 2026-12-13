// @effect-diagnostics nodeBuiltinImport:off - Desktop paths and content fingerprints are platform-specific.
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import { SHARED_GLOBAL_SKILL_TARGET } from "@t3tools/contracts";
import type {
  SkillManagerRequest,
  SkillManagerSnapshot,
  SkillManagerSkill,
  SkillManagerTarget,
} from "@t3tools/contracts";
import type { SkillManagerRunner } from "./SkillManager.ts";
import { readSkillStatus } from "./SkillManagerGlobal.ts";

type Request = Extract<SkillManagerRequest, { kind: "deletePreview" }>;
const readRepo = Schema.decodeUnknownSync(
  Schema.Struct({
    skills_dir: Schema.NonEmptyString,
    pending_base_dir: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);
const readRemoval = Schema.decodeUnknownSync(
  Schema.Struct({
    ok: Schema.Boolean,
    deleted: Schema.Number,
    dry_run: Schema.Boolean,
    failed: Schema.Array(Schema.String),
  }),
);

export function createSkillDeletion(
  runner: SkillManagerRunner,
  inspect: (target: SkillManagerTarget) => Promise<SkillManagerSnapshot>,
  normalize: (value: string, windows: boolean) => string,
  refuse: (message: string) => Error,
) {
  function checkReport(raw: unknown, dry: boolean) {
    const report = readRemoval(raw);
    if (!report.ok || report.deleted !== 1 || report.failed.length || report.dry_run !== dry)
      throw refuse("Infra did not confirm removal of exactly one skill.");
  }
  function deployments(skill: SkillManagerSkill, raw: unknown) {
    const status = readSkillStatus(raw);
    if (status.id !== skill.id || status.name !== skill.name || status.path !== skill.path)
      throw refuse("The selected skill changed. Refresh the library.");
    // Infra removes even failed or unregistered deployment targets, which the list can omit.
    return [
      ...new Set([
        ...skill.deployedTo,
        ...status.deployed_to,
        ...status.agents
          .filter((agent) => agent.deployed || agent.target_path !== null)
          .map((agent) => agent.key),
      ]),
    ];
  }

  async function stillUndeployed(target: SkillManagerTarget, skill: SkillManagerSkill) {
    return (
      !(await shared(target, skill)) &&
      deployments(skill, await runner.run(target, ["skills", "status", skill.id])).length === 0
    );
  }

  async function shared(target: SkillManagerTarget, skill: SkillManagerSkill) {
    return (
      target.platform === "darwin" &&
      (await runner.sharedSkillLinks?.slot(skill.path))?.startsWith("link:")
    );
  }

  async function plan({ target, skillId }: Request) {
    if (
      target.projectId !== undefined ||
      target.projectPath !== undefined ||
      !runner.libraryEntry ||
      !skillId ||
      /^-|[\0\r\n]/.test(skillId)
    )
      throw refuse("Select one central library skill.");
    const snapshot = await inspect(target);
    const matches = snapshot.library.filter((row) => row.id === skillId);
    const skill = matches[0];
    if (!skill || matches.length !== 1) throw refuse("Refresh the library before deleting.");
    const commands = [
      ["repo", "status"],
      ["skills", "status", skillId],
      ["skills", "remove", skillId, "--dry-run"],
    ];
    const [repo, raw, dry] = runner.runMany
      ? await runner.runMany(target, commands)
      : await Promise.all(commands.map((args) => runner.run(target, args)));
    const library = readRepo(repo);
    const win = target.platform === "windows";
    const path = win ? NodePath.win32 : NodePath.posix;
    const key = (value: string) => normalize(value, win).normalize("NFC").toLowerCase();
    const folder = key(skill.path);
    if (
      library.pending_base_dir ||
      !path.isAbsolute(skill.path) ||
      !path.isAbsolute(library.skills_dir) ||
      path.basename(skill.path).startsWith(".") ||
      normalize(path.join(library.skills_dir, path.basename(skill.path)), win) !==
        normalize(skill.path, win) ||
      snapshot.library.some(
        (row) =>
          row.id !== skillId &&
          (key(row.path) === folder || key(row.path).startsWith(folder + "/")),
      ) ||
      snapshot.projects.some(
        (row) => key(row.path) === folder || key(row.path).startsWith(folder + "/"),
      )
    )
      throw refuse("The selected directory is not an isolated central skill.");
    checkReport(dry, true);
    const agents = deployments(skill, raw);
    if (await shared(target, skill)) agents.push(SHARED_GLOBAL_SKILL_TARGET);
    if (agents.length) return { skill, agents, fingerprint: null };
    const entry = await runner.libraryEntry(target, skill.path);
    if (!entry.startsWith("copy:")) throw refuse("The central directory is missing or unsafe.");
    const digest = await runner.digest(target, [skill.path]);
    const fingerprint = NodeCrypto.createHash("sha256")
      .update(JSON.stringify([skill, entry, digest]))
      .digest("hex");
    return { skill, agents, fingerprint };
  }

  async function apply({ target, skillId }: Request, path: string) {
    checkReport(await runner.run(target, ["skills", "remove", skillId, "--yes"]), false);
    const snapshot = await inspect(target);
    // The CLI can report a deleted database row even when filesystem removal failed.
    if (
      snapshot.library.some((row) => row.id === skillId || row.path === path) ||
      (await runner.libraryEntry?.(target, path)) !== "missing"
    )
      throw new Error("Skill deletion could not be verified");
    return snapshot;
  }
  return { plan, stillUndeployed, apply };
}
