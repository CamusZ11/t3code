// @effect-diagnostics nodeBuiltinImport:off - Preview fingerprints stay in the Electron main process.
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import type { SkillManagerSync, SkillManagerTarget } from "@t3tools/contracts";
import type { SkillManagerRunner } from "./SkillManager.ts";

const statusSchema = Schema.Struct({
  is_repo: Schema.Boolean,
  remote_url: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  has_changes: Schema.Boolean,
  ahead: Schema.Number,
  behind: Schema.Number,
  upstream_health: Schema.String,
});
export const validPull = Schema.is(statusSchema);
const readStatus = Schema.decodeUnknownSync(statusSchema);
const readRepo = Schema.decodeUnknownSync(
  Schema.Struct({
    skills_dir: Schema.NonEmptyString,
    pending_base_dir: Schema.optionalKey(Schema.String),
  }),
);
const readSkills = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      name: Schema.NonEmptyString,
    }),
  ),
);
export const gitEvidence = Schema.Struct({
  head: Schema.String,
  upstream: Schema.String,
  dirty: Schema.Boolean,
  trailers: Schema.Array(Schema.String),
});
export type GitEvidence = typeof gitEvidence.Type;

function hasConflict(trailers: readonly string[]) {
  const pending = new Set<string>();
  for (const line of trailers) {
    const match = /^\s*Skills-Manager-(Conflicts|Resolved):\s*(.*)$/.exec(line);
    if (!match) continue;
    for (const id of match[2]!
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)) {
      if (match[1] === "Conflicts") pending.add(id);
      else pending.delete(id);
    }
  }
  return pending.size !== 0;
}

async function inventory(runner: SkillManagerRunner, target: SkillManagerTarget) {
  const commands = [
    ["git", "status"],
    ["repo", "status"],
    ["skills", "list"],
  ];
  const [rawStatus, rawRepo, rawSkills] = runner.runMany
    ? await runner.runMany(target, commands)
    : await Promise.all(commands.map((args) => runner.run(target, args)));
  const status = readStatus(rawStatus);
  const repo = readRepo(rawRepo);
  const skills = [...readSkills(rawSkills)].sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(skills.map((row) => row.id)).size !== skills.length)
    throw new Error("Duplicate skill IDs");
  const git =
    status.is_repo && status.upstream_health === "healthy" && status.remote_url?.trim()
      ? await runner.gitEvidence(target, repo.skills_dir)
      : null;
  const valid =
    git &&
    [git.head, git.upstream].every((value) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value));
  return { status, repo, skills, git: valid ? git : null };
}

export async function previewLibrarySync(runner: SkillManagerRunner, target: SkillManagerTarget) {
  const [mac, windows] = await Promise.all([
    inventory(runner, { platform: "darwin", machine: "local", environmentId: "local" }),
    inventory(runner, target),
  ]);
  const local = mac.status;
  const remote = windows.status;
  const sameSource =
    local.is_repo &&
    remote.is_repo &&
    !!local.remote_url?.trim() &&
    local.remote_url.trim() === remote.remote_url?.trim() &&
    !!local.branch?.trim() &&
    local.branch === remote.branch;
  const ids = new Set(windows.skills.map((row) => row.id));
  const missing = mac.skills.filter((row) => !ids.has(row.id));
  const version: SkillManagerSync["version"] =
    !sameSource ||
    !mac.git ||
    !windows.git ||
    local.has_changes ||
    remote.has_changes ||
    mac.git.dirty ||
    windows.git.dirty
      ? "unknown"
      : mac.git.head === windows.git.head
        ? "same"
        : "different";
  let blocked: SkillManagerSync["blocked"] = null;
  if (!sameSource) blocked = "source";
  else if (!mac.git || !windows.git || mac.repo.pending_base_dir || windows.repo.pending_base_dir)
    blocked = "upstream";
  else if (hasConflict(windows.git.trailers) || hasConflict(mac.git.trailers)) blocked = "conflict";
  else if (remote.has_changes || windows.git.dirty) blocked = "changes";
  else if (remote.ahead > 0 && remote.behind > 0) blocked = "diverged";
  else if (remote.ahead > 0) blocked = "ahead";
  else if (remote.behind === 0 && windows.git.head !== windows.git.upstream) blocked = "upstream";
  const sync: SkillManagerSync = { missing, version, blocked, behind: remote.behind };
  const fingerprint = NodeCrypto.createHash("sha256")
    .update(JSON.stringify([mac, windows]))
    .digest("hex");
  return {
    sync,
    fingerprint,
    source: NodeCrypto.createHash("sha256")
      .update(JSON.stringify([remote.remote_url, remote.branch, windows.repo.skills_dir]))
      .digest("hex"),
  };
}
