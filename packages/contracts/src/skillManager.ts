import * as Schema from "effect/Schema";

export const SkillManagerTarget = Schema.Struct({
  environmentId: Schema.NonEmptyString,
  bindingId: Schema.optionalKey(Schema.NonEmptyString),
  platform: Schema.Literals(["darwin", "windows"]),
  machine: Schema.NonEmptyString,
  projectId: Schema.optionalKey(Schema.NonEmptyString),
  projectPath: Schema.optionalKey(Schema.NonEmptyString),
});
export type SkillManagerTarget = typeof SkillManagerTarget.Type;
export const SHARED_GLOBAL_SKILL_TARGET = "t3-shared-global";
const globalAction = Schema.Literals(["deploy", "undeploy"]);
const action = Schema.Literals(["deploy", "undeploy", "enable", "disable"]);
export const SkillManagerRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("deletePreview"),
    target: SkillManagerTarget,
    skillId: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("deleteExecute"), ticket: Schema.NonEmptyString }),
  Schema.Struct({
    kind: Schema.Literal("copyPreview"),
    target: SkillManagerTarget,
    skillId: Schema.NonEmptyString,
    agent: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("copyExecute"), ticket: Schema.NonEmptyString }),
  Schema.Struct({
    kind: Schema.Literal("globalPreview"),
    target: SkillManagerTarget,
    action: globalAction,
    skillId: Schema.NonEmptyString,
    agent: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("syncPreview"), target: SkillManagerTarget }),
  Schema.Struct({ kind: Schema.Literal("syncExecute"), ticket: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("cached"), target: SkillManagerTarget }),
  Schema.Struct({
    kind: Schema.Literal("inspect"),
    target: SkillManagerTarget,
    force: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("detail"),
    target: SkillManagerTarget,
    skillId: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("preview"),
    target: SkillManagerTarget,
    action,
    skillId: Schema.NonEmptyString,
    agent: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("execute"), ticket: Schema.NonEmptyString }),
]);
export type SkillManagerRequest = typeof SkillManagerRequest.Type;
export const SkillManagerSkill = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  path: Schema.String,
  enabled: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  presetIds: Schema.Array(Schema.String),
  deployedTo: Schema.Array(Schema.String),
  globallyShared: Schema.optionalKey(Schema.Boolean),
  globalShareOccupied: Schema.optionalKey(Schema.Boolean),
});
export const SkillManagerAgent = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  installed: Schema.Boolean,
  enabled: Schema.Boolean,
  skillsDir: Schema.String,
  sharedBy: Schema.Array(Schema.String),
});
export const SkillManagerProject = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  path: Schema.String,
  exists: Schema.Boolean,
});
export const SkillManagerProjectSkill = Schema.Struct({
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  path: Schema.String,
  relativePath: Schema.String,
  agent: Schema.String,
  enabled: Schema.Boolean,
  syncStatus: Schema.String,
  matchedSkillId: Schema.NullOr(Schema.String),
});
export const SkillManagerSnapshot = Schema.Struct({
  target: SkillManagerTarget,
  machine: Schema.String,
  sharedSkillsDir: Schema.optionalKey(Schema.String),
  library: Schema.Array(SkillManagerSkill),
  agents: Schema.Array(SkillManagerAgent),
  projects: Schema.Array(SkillManagerProject),
  presets: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, skillCount: Schema.Number }),
  ),
  project: Schema.NullOr(SkillManagerProject),
  projectSkills: Schema.Array(SkillManagerProjectSkill),
  capabilities: Schema.Struct({
    deploy: Schema.Boolean,
    undeploy: Schema.Boolean,
    toggle: Schema.Boolean,
    global: Schema.optionalKey(Schema.Boolean),
  }),
});
export type SkillManagerSnapshot = typeof SkillManagerSnapshot.Type;
export type SkillManagerSkill = typeof SkillManagerSkill.Type;
export type SkillManagerAgent = typeof SkillManagerAgent.Type;
export type SkillManagerProjectSkill = typeof SkillManagerProjectSkill.Type;
export type SkillManagerProject = typeof SkillManagerProject.Type;
export const SkillManagerSync = Schema.Struct({
  missing: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  version: Schema.Literals(["same", "different", "unknown"]),
  blocked: Schema.NullOr(
    Schema.Literals(["source", "changes", "ahead", "diverged", "conflict", "upstream", "current"]),
  ),
  behind: Schema.Number,
});
export type SkillManagerSync = typeof SkillManagerSync.Type;
export const SkillManagerErrorCode = Schema.Literals([
  "ssh_connect",
  "ssh_disconnected",
  "identity_mismatch",
  "cli_unavailable",
  "inventory_invalid",
]);
export type SkillManagerErrorCode = typeof SkillManagerErrorCode.Type;
export const SkillManagerResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("deletePreview"),
    ticket: Schema.NullOr(Schema.NonEmptyString),
    expiresAt: Schema.Number,
    skillId: Schema.String,
    skill: Schema.String,
    path: Schema.String,
    agents: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    status: Schema.Literal("copyPreview"),
    skill: Schema.String,
    agent: Schema.String,
    path: Schema.String,
    added: Schema.Array(Schema.String),
    modified: Schema.Array(Schema.String),
    removed: Schema.Array(Schema.String),
    blocked: Schema.NullOr(
      Schema.Literals(["link", "unverified", "baseline", "modified", "current"]),
    ),
    ticket: Schema.NullOr(Schema.String),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    status: Schema.Literal("globalPreview"),
    ticket: Schema.String,
    action: globalAction,
    skill: Schema.String,
    agent: Schema.String,
    paths: Schema.Array(Schema.String),
    sharedBy: Schema.Array(Schema.String),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    status: Schema.Literal("syncPreview"),
    sync: SkillManagerSync,
    ticket: Schema.NullOr(Schema.String),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({ status: Schema.Literal("syncApplied"), sync: SkillManagerSync }),
  Schema.Struct({ status: Schema.Literal("miss") }),
  Schema.Struct({
    status: Schema.Literal("cached"),
    snapshot: SkillManagerSnapshot,
    readAt: Schema.Number,
  }),
  Schema.Struct({
    status: Schema.Literal("snapshot"),
    snapshot: SkillManagerSnapshot,
    readAt: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    status: Schema.Literal("detail"),
    skillId: Schema.String,
    markdown: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("preview"),
    ticket: Schema.String,
    action,
    skill: Schema.String,
    agent: Schema.String,
    project: SkillManagerProject,
    paths: Schema.Array(Schema.String),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({ status: Schema.Literal("applied"), snapshot: SkillManagerSnapshot }),
  Schema.Struct({
    status: Schema.Literals(["error", "unsupported", "uncertain", "stale"]),
    message: Schema.String,
    code: Schema.optionalKey(SkillManagerErrorCode),
  }),
]);
export type SkillManagerResult = typeof SkillManagerResult.Type;
export type SkillManagerBridge = (request: SkillManagerRequest) => Promise<SkillManagerResult>;
