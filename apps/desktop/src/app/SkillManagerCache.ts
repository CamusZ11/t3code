// @effect-diagnostics nodeBuiltinImport:off - Private Electron profile cache with atomic file replacement.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import {
  SkillManagerSnapshot,
  type SkillManagerTarget,
  type SkillManagerResult,
} from "@t3tools/contracts";

export interface SkillCacheOptions {
  readonly directory: string;
  readonly stateDir: string;
}

const readOnly = { deploy: false, undeploy: false, toggle: false, global: false };
const limit = 24;
const maxBytes = 4 * 1024 * 1024;
const cacheSchema = Schema.Struct({
  version: Schema.Literal(1),
  profile: Schema.String,
  entries: Schema.Array(Schema.Struct({ snapshot: SkillManagerSnapshot, readAt: Schema.Number })),
});
type Entry = (typeof cacheSchema.Type)["entries"][number];
const decodeFile = Schema.decodeUnknownSync(cacheSchema);
const selectMetadata = Schema.encodeSync(SkillManagerSnapshot);
const keyOf = (target: SkillManagerTarget) =>
  JSON.stringify([
    target.environmentId,
    target.bindingId ?? null,
    target.platform,
    target.machine,
    target.projectId ?? null,
    target.projectPath ?? null,
  ]);
const replacedBinding = (old: SkillManagerTarget, next: SkillManagerTarget) =>
  old.environmentId === next.environmentId &&
  (old.bindingId !== next.bindingId ||
    old.machine !== next.machine ||
    old.platform !== next.platform ||
    (next.projectId !== undefined &&
      old.projectId === next.projectId &&
      old.projectPath !== next.projectPath));

function validBinding({ snapshot, readAt }: Entry, now: number) {
  const { target, project } = snapshot;
  if (
    !Number.isSafeInteger(readAt) ||
    readAt < 0 ||
    readAt > now ||
    snapshot.machine.toLowerCase() !== target.machine.toLowerCase()
  )
    return false;
  if (!target.projectPath)
    return !target.projectId && !project && snapshot.projectSkills.length === 0;
  const win = target.platform === "windows";
  const path = win ? NodePath.win32 : NodePath.posix;
  if (
    !path.isAbsolute(target.projectPath) ||
    (win && !/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(target.projectPath))
  )
    return false;
  const comparable = (value: string) =>
    win
      ? value
          .replaceAll("\\", "/")
          .replace(/^\/\/\?\//, "")
          .toLowerCase()
          .replace(/\/+$/, "")
      : value.replace(/\/+$/, "");
  return project
    ? comparable(target.projectPath) === comparable(project.path) &&
        snapshot.projects.some(
          (item) => item.id === project.id && comparable(item.path) === comparable(project.path),
        )
    : snapshot.projectSkills.length === 0;
}

export function createSkillCache(options: SkillCacheOptions | undefined, now: () => number) {
  const profile = NodeCrypto.createHash("sha256")
    .update(options?.stateDir ?? "")
    .digest("hex");
  const file = options ? NodePath.join(options.directory, "v1-" + profile + ".json") : null;
  let entries: Entry[] = [];
  async function load() {
    if (!file) return;
    const stat = await NodeFSP.lstat(file);
    if (!stat.isFile() || stat.size > maxBytes || (stat.mode & 0o077) !== 0) return;
    const data = decodeFile(JSON.parse(await NodeFSP.readFile(file, "utf8")), {
      onExcessProperty: "error",
    });
    if (data.profile !== profile || data.entries.length > limit) return;
    entries = data.entries.filter((entry) => validBinding(entry, now()));
  }
  let queue = load().catch(() => {});
  const save = async () => {
    if (!file || !options) return;
    const temp = file + "." + NodeCrypto.randomUUID() + ".tmp";
    try {
      await NodeFSP.mkdir(options.directory, { recursive: true, mode: 0o700 });
      const body = JSON.stringify({ version: 1, profile, entries });
      await NodeFSP.writeFile(temp, body, { mode: 0o600, flag: "wx" });
      await NodeFSP.rename(temp, file);
    } finally {
      await NodeFSP.rm(temp, { force: true }).catch(() => {});
    }
  };
  const update = (change: () => void) => {
    queue = queue
      .then(async () => {
        change();
        await save();
      })
      .catch(() => {});
    return queue;
  };
  const inflight = new Map<
    string,
    { target: SkillManagerTarget; result: Promise<SkillManagerResult> }
  >();
  const recent = new Map<string, Entry>();
  const forgetOnline = (target: SkillManagerTarget) => {
    for (const [key, entry] of recent)
      if (entry.snapshot.target.environmentId === target.environmentId) recent.delete(key);
  };
  const cancel = (target: SkillManagerTarget) => {
    forgetOnline(target);
    for (const [key, request] of inflight)
      if (request.target.environmentId === target.environmentId) inflight.delete(key);
  };
  const invalidate = (target: SkillManagerTarget, keepCenter = false) => {
    cancel(target);
    return update(() => {
      entries = entries.filter(
        (entry) =>
          entry.snapshot.target.environmentId !== target.environmentId ||
          (keepCenter &&
            !entry.snapshot.target.projectPath &&
            !replacedBinding(entry.snapshot.target, target)),
      );
    });
  };
  const remember = (snapshot: SkillManagerSnapshot, readAt: number) =>
    update(() => {
      const metadata = selectMetadata({
        ...snapshot,
        capabilities: readOnly,
      });
      const entry = { snapshot: metadata, readAt };
      if (!validBinding(entry, now())) return;
      const key = keyOf(snapshot.target);
      entries = entries.filter(
        ({ snapshot: previous }) =>
          !replacedBinding(previous.target, snapshot.target) && keyOf(previous.target) !== key,
      );
      entries.unshift(entry);
      entries.length = Math.min(entries.length, limit);
      while (entries.length && Buffer.byteLength(JSON.stringify(entries)) > maxBytes - 256)
        entries.pop();
    });
  const cached = async (target: SkillManagerTarget): Promise<SkillManagerResult> => {
    await queue;
    const entry = entries.find((item) => keyOf(item.snapshot.target) === keyOf(target));
    return entry && validBinding(entry, now())
      ? {
          status: "cached",
          readAt: entry.readAt,
          snapshot: { ...entry.snapshot, capabilities: { ...readOnly } },
        }
      : { status: "miss" };
  };
  const inspect = (
    target: SkillManagerTarget,
    force: boolean,
    read: () => Promise<SkillManagerSnapshot>,
  ): Promise<SkillManagerResult> => {
    const key = keyOf(target);
    for (const [id, prior] of inflight)
      if (replacedBinding(prior.target, target)) inflight.delete(id);
    for (const [id, prior] of recent)
      if (replacedBinding(prior.snapshot.target, target)) recent.delete(id);
    const previous = recent.get(key);
    const age = previous ? now() - previous.readAt : Infinity;
    if (!force && previous && age >= 0 && age < 10000)
      return Promise.resolve({ status: "snapshot", ...previous });
    recent.delete(key);
    const existing = inflight.get(key);
    if (!force && existing) return existing.result;
    const stale = { status: "stale", message: "A newer skill inventory was requested." } as const;
    const result: Promise<SkillManagerResult> = Promise.resolve().then(async () => {
      try {
        const snapshot = await read();
        const readAt = now();
        if (inflight.get(key)?.result !== result) return stale;
        await remember(snapshot, readAt);
        if (inflight.get(key)?.result !== result) return stale;
        recent.set(key, { snapshot, readAt });
        if (recent.size > limit) recent.delete(recent.keys().next().value!);
        return { status: "snapshot" as const, snapshot, readAt };
      } catch (error) {
        if (inflight.get(key)?.result !== result) return stale;
        throw error;
      } finally {
        if (inflight.get(key)?.result === result) inflight.delete(key);
      }
    });
    inflight.set(key, { target, result });
    return result;
  };
  return { cached, inspect, invalidate, cancel, remember, forgetOnline };
}
