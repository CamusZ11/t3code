// @effect-diagnostics nodeBuiltinImport:off - Match Infra's platform paths and bind the exact deployment to a desktop preview.
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import type {
  SkillManagerRequest,
  SkillManagerSnapshot,
  SkillManagerTarget,
} from "@t3tools/contracts";
import type { SkillManagerRunner } from "./SkillManager.ts";

type Request = Extract<SkillManagerRequest, { kind: "globalPreview" }>;
const text = Schema.NonEmptyString;
export const readSkillStatus = Schema.decodeUnknownSync(
  Schema.Struct({
    id: text,
    name: text,
    path: text,
    deployed_to: Schema.Array(text),
    agents: Schema.Array(
      Schema.Struct({ key: text, deployed: Schema.Boolean, target_path: Schema.NullOr(text) }),
    ),
  }),
);
const readReport = Schema.decodeUnknownSync(
  Schema.Struct({
    ok: Schema.Boolean,
    action: text,
    dry_run: Schema.Boolean,
    agents: Schema.Array(text),
    skills: Schema.Array(text),
    skill_count: Schema.Number,
    pair_count: Schema.Number,
    changed_pairs: Schema.Number,
    preserved: Schema.optionalKey(Schema.Array(text)),
  }),
);
const sorted = (keys: readonly string[]) => JSON.stringify([...keys].sort());
export function createGlobalDeployment(
  runner: SkillManagerRunner,
  inspect: (target: SkillManagerTarget) => Promise<SkillManagerSnapshot>,
  normalize: (value: string, windows: boolean) => string,
  refuse: (message: string) => Error,
) {
  async function state(input: Request, expected: boolean, previousPath?: string) {
    const { agent, skillId, target } = input;
    if (target.projectPath !== undefined || target.projectId !== undefined)
      throw refuse("Select a device, not a project, for a global deployment.");
    if ([agent, skillId].some((value) => !value || value.startsWith("-") || /[\0\r\n]/.test(value)))
      throw refuse("Invalid global deployment selection.");
    const snapshot = await inspect(target);
    const skill = snapshot.library.find((row) => row.id === skillId);
    const tool = snapshot.agents.find((row) => row.key === agent);
    if (!skill || !tool) throw refuse("The selected skill or Agent is no longer available.");
    if (input.action === "deploy" && (!tool.installed || !tool.enabled))
      throw refuse("Install and enable this Agent before deploying.");
    const win = target.platform === "windows";
    const path = win ? NodePath.win32 : NodePath.posix;
    const norm = (value: string) => normalize(value, win);
    const folder = norm(tool.skillsDir);
    const status = readSkillStatus(await runner.run(target, ["skills", "status", skillId]));
    const selected = status.agents.filter((row) => row.key === agent);
    const entry = selected[0];
    if (
      !entry ||
      selected.length !== 1 ||
      status.id !== skillId ||
      status.name !== skill.name ||
      norm(status.path) !== norm(skill.path) ||
      sorted(status.deployed_to) !== sorted(skill.deployedTo) ||
      entry.deployed !== skill.deployedTo.includes(agent)
    )
      throw refuse("The global deployment records changed. Refresh the library.");
    if (entry.deployed !== expected)
      throw refuse(
        expected
          ? "No managed global deployment was found for this Agent."
          : "This skill is already deployed globally to this Agent.",
      );
    if (!!entry.target_path !== expected)
      throw refuse(
        "Infra has an incomplete global deployment record. Its files have been preserved.",
      );
    const destination =
      entry.target_path ?? previousPath ?? path.join(tool.skillsDir, path.basename(skill.path));
    const deployed = norm(destination);
    const comparisonPath = (value: string) =>
      norm(path.normalize(value)).normalize("NFC").toLowerCase();
    const skillRoot = comparisonPath(destination);
    if (
      !path.isAbsolute(tool.skillsDir) ||
      !path.isAbsolute(skill.path) ||
      norm(path.dirname(destination)) !== folder ||
      norm(path.join(tool.skillsDir, path.basename(destination))) !== deployed ||
      [".", "..", ""].includes(path.basename(destination)) ||
      deployed === norm(skill.path) ||
      deployed.startsWith(norm(skill.path) + "/") ||
      norm(skill.path).startsWith(deployed + "/") ||
      snapshot.projects.some((project) => {
        const root = comparisonPath(project.path);
        return (
          skillRoot === root || skillRoot.startsWith(root + "/") || root.startsWith(skillRoot + "/")
        );
      })
    )
      throw refuse(
        "The selected global directory overlaps a project or library, or the recorded path is outside this Agent's directory.",
      );
    const others = status.agents
      .filter((row) => row.key !== agent && row.target_path !== null)
      .sort((a, b) => a.key.localeCompare(b.key));
    if (others.some((row) => row.target_path && norm(row.target_path) === deployed))
      throw refuse(
        "Another Agent has a deployment at the same path. Its files have been preserved.",
      );
    const proof = await runner.physical(
      target,
      destination,
      expected ? skill.path : undefined,
      tool.skillsDir,
    );
    // Infra checks the recorded link type at removal, but recursively deletes ordinary copies.
    if (expected && input.action === "undeploy" && proof !== "link")
      throw refuse(
        "Only verified links to the central library can be withdrawn globally. The local copy has been preserved.",
      );
    const content = await runner.digest(target, [
      skill.path,
      ...(expected && proof !== "link" ? [destination] : []),
    ]);
    return { snapshot, skill, tool, destination, proof, content, others };
  }
  function checkReport(raw: unknown, input: Request, name: string, dry: boolean) {
    const report = readReport(raw);
    if (
      !report.ok ||
      report.action !== input.action ||
      report.dry_run !== dry ||
      report.agents.length !== 1 ||
      report.agents[0] !== input.agent ||
      report.skills.length !== 1 ||
      report.skills[0] !== name ||
      report.skill_count !== 1 ||
      report.pair_count !== 1 ||
      report.changed_pairs !== 1 ||
      report.preserved?.length
    )
      throw refuse("Infra did not confirm a change to exactly one global deployment.");
  }
  async function plan(input: Request) {
    const { skill, tool, destination, proof, content, others } = await state(
      input,
      input.action === "undeploy",
    );
    const before = { skill, tool, destination, proof, content, others };
    const args = ["skills", input.action, input.skillId, "--agent", input.agent];
    checkReport(
      await runner.run(input.target, [...args, "--dry-run"]),
      input,
      before.skill.name,
      true,
    );
    const fingerprint = NodeCrypto.createHash("sha256")
      .update(JSON.stringify(before))
      .digest("hex");
    return { ...before, args, fingerprint };
  }
  async function apply(input: Request, before: Awaited<ReturnType<typeof plan>>) {
    const result = await runner.run(input.target, before.args);
    checkReport(result, input, before.skill.name, false);
    const after = await state(input, input.action === "deploy", before.destination);
    const win = input.target.platform === "windows";
    if (
      normalize(after.skill.path, win) !== normalize(before.skill.path, win) ||
      normalize(after.tool.skillsDir, win) !== normalize(before.tool.skillsDir, win) ||
      (input.action === "deploy" &&
        normalize(after.destination, win) !== normalize(before.destination, win)) ||
      after.content !== before.content ||
      JSON.stringify(after.others) !== JSON.stringify(before.others)
    )
      throw new Error("Global deployment readback was inconsistent");
    return after.snapshot;
  }
  return { plan, apply };
}
