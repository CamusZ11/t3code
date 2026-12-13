import type {
  SkillManagerBridge,
  SkillManagerSnapshot,
  SkillManagerTarget,
} from "@t3tools/contracts";

export type BatchAction = "deploy" | "undeploy";
export type BatchSelection = {
  action: BatchAction;
  skills: readonly string[];
  agents: readonly string[];
  presets?: readonly string[];
};
export type BatchRow = {
  skillId: string;
  name: string;
  agent: string;
  action: BatchAction;
  path: string;
  shared: readonly string[];
  state:
    | "ready"
    | "skip"
    | "conflict"
    | "checking"
    | "writing"
    | "verified"
    | "failed"
    | "unknown"
    | "notRun";
  reason?: "shared" | "changed" | "path" | "preset" | "unavailable";
  message?: string;
};

function pathKey(value: string, target: SkillManagerTarget) {
  const clean = (target.platform === "windows" ? value.replaceAll("\\", "/") : value).replace(
    /\/+$/,
    "",
  );
  return target.platform === "windows" ? clean.toLowerCase() : clean;
}
function same(a: readonly string[], b: readonly string[]) {
  return (
    a.length === b.length && new Set(a).size === a.length && a.every((value) => b.includes(value))
  );
}
export function matchesCenter(target: SkillManagerTarget, data: SkillManagerSnapshot) {
  const actual = data.target;
  return (
    !target.projectPath &&
    !target.projectId &&
    !actual.projectPath &&
    !actual.projectId &&
    !data.project &&
    data.capabilities.global === true &&
    target.environmentId === actual.environmentId &&
    target.bindingId === actual.bindingId &&
    target.platform === actual.platform &&
    target.machine === actual.machine &&
    data.machine.toLowerCase() === target.machine.toLowerCase()
  );
}
function presetsChanged(
  before: SkillManagerSnapshot,
  after: SkillManagerSnapshot,
  presets: readonly string[],
) {
  const members = (data: SkillManagerSnapshot, id: string) =>
    data.library.filter((skill) => skill.presetIds.includes(id)).map((skill) => skill.id);
  return presets.some(
    (id) =>
      !after.presets.some((p) => p.id === id) || !same(members(before, id), members(after, id)),
  );
}
export function planBatch(
  before: SkillManagerSnapshot,
  data: SkillManagerSnapshot,
  selection: BatchSelection,
): BatchRow[] {
  const { target } = before;
  const rows: BatchRow[] = [];
  const slots = new Map<string, BatchRow>();
  const changed = presetsChanged(before, data, selection.presets ?? []);
  const normalize = (value: string) => pathKey(value, target);
  for (const skillId of new Set(selection.skills)) {
    const original = before.library.find((s) => s.id === skillId);
    const skill = data.library.find((s) => s.id === skillId);
    for (const agent of new Set(selection.agents)) {
      const prior = before.agents.find((a) => a.key === agent);
      const tool = data.agents.find((a) => a.key === agent);
      const folder = tool?.skillsDir.replace(/[\\/]+$/, "") ?? "";
      const basename = skill?.path.split(/[\\/]/).at(-1) ?? "";
      const path =
        folder + (target.platform === "windows" && folder.includes("\\") ? "\\" : "/") + basename;
      const row: BatchRow = {
        skillId,
        name: original?.name ?? skillId,
        agent,
        action: selection.action,
        path,
        shared: tool?.sharedBy ?? [],
        state: "conflict",
      };
      rows.push(row);
      if (changed) {
        row.reason = "preset";
        continue;
      }
      if (
        !matchesCenter(target, data) ||
        !original ||
        !skill ||
        !prior ||
        !tool ||
        skill.name !== original.name ||
        normalize(skill.path) !== normalize(original.path) ||
        normalize(prior.skillsDir) !== normalize(folder) ||
        !same(prior.sharedBy, tool.sharedBy) ||
        !tool.sharedBy.includes(agent)
      ) {
        row.reason = "changed";
        continue;
      }
      const deployed = skill.deployedTo.includes(agent);
      if (deployed === (selection.action === "deploy")) {
        row.state = "skip";
        continue;
      }
      if (selection.action === "deploy" && (!tool.installed || !tool.enabled)) {
        row.reason = "unavailable";
        continue;
      }
      if (
        !basename ||
        basename === "." ||
        basename === ".." ||
        !(target.platform === "windows"
          ? /^(?:[a-z]:\/|\/\/)/.test(normalize(folder))
          : folder.startsWith("/"))
      ) {
        row.reason = "path";
        continue;
      }
      const slot = normalize(path).toLowerCase();
      const other = slots.get(slot);
      if (other) {
        other.state = "conflict";
        other.reason = "shared";
        row.reason = "shared";
        continue;
      }
      slots.set(slot, row);
      if (skill.deployedTo.some((key) => key !== agent && tool.sharedBy.includes(key))) {
        row.reason = "shared";
        continue;
      }
      row.state = "ready";
    }
  }
  return rows;
}

function verifiedRows(
  initial: SkillManagerSnapshot,
  after: SkillManagerSnapshot,
  rows: readonly BatchRow[],
  index = -1,
) {
  const { target } = initial;
  return rows
    .filter((item, i) => i === index || item.state === "verified")
    .every((item) => {
      const skill = after.library.find((s) => s.id === item.skillId);
      const source = initial.library.find((s) => s.id === item.skillId);
      const tool = after.agents.find((a) => a.key === item.agent);
      return (
        skill &&
        source &&
        tool &&
        skill.name === item.name &&
        pathKey(skill.path, target) === pathKey(source.path, target) &&
        same(tool.sharedBy, item.shared) &&
        pathKey(item.path, target).slice(0, pathKey(item.path, target).lastIndexOf("/")) ===
          pathKey(tool.skillsDir, target) &&
        skill.deployedTo.includes(item.agent) === (item.action === "deploy")
      );
    });
}

export function interruptedRows(rows: readonly BatchRow[]): BatchRow[] {
  return rows.map((row) => {
    if (row.state === "checking" || row.state === "writing") return { ...row, state: "unknown" };
    if (row.state === "ready") return { ...row, state: "notRun" };
    return row;
  });
}

export async function runBatch({
  rows,
  initial,
  bridge,
  signal,
  onRead,
  onRows,
  presets = [],
  retry = false,
}: {
  rows: readonly BatchRow[];
  initial: SkillManagerSnapshot;
  bridge: SkillManagerBridge;
  signal: AbortSignal;
  onRead: (data: SkillManagerSnapshot, readAt?: number) => void;
  onRows: (rows: BatchRow[]) => void;
  presets?: readonly string[];
  retry?: boolean;
}) {
  const { target } = initial;
  const next = rows.slice();
  const publish = (index: number, update: Partial<BatchRow>) => {
    next[index] = { ...next[index]!, ...update };
    onRows(next.slice());
  };
  const force = await bridge({ kind: "inspect", target, force: true });
  if (signal.aborted) return;
  if (force.status !== "snapshot" || !matchesCenter(target, force.snapshot))
    throw new Error("Unavailable");
  let current = force.snapshot;
  if (!verifiedRows(initial, current, next)) throw new Error("Unverified");
  onRead(current, force.readAt);
  for (const [index, row] of rows.entries()) {
    if (signal.aborted) return;
    if (row.state !== (retry ? "failed" : "ready")) continue;
    const { skillId, agent, action } = row;
    const planned = planBatch(initial, current, {
      action,
      skills: [skillId],
      agents: [agent],
      presets,
    })[0]!;
    if (planned.state !== "ready") {
      publish(index, planned);
      if (planned.state === "conflict") return interruptedRows(next);
      continue;
    }
    publish(index, { state: "checking", message: "" });
    const preview = await bridge({ kind: "globalPreview", target, skillId, agent, action });
    if (signal.aborted) return;
    if (preview.status === "unsupported") {
      publish(index, { state: "failed", message: preview.message });
      continue;
    }
    if (preview.status === "stale") {
      publish(index, { state: "conflict", reason: "changed" });
      return interruptedRows(next);
    }
    if (preview.status !== "globalPreview") throw new Error("Unavailable");
    const pathMatches =
      preview.paths.length === 1 &&
      pathKey(preview.paths[0]!, target) === pathKey(row.path, target);
    if (
      !preview.ticket ||
      !Number.isFinite(preview.expiresAt) ||
      preview.expiresAt <= Date.now() ||
      preview.agent !== agent ||
      preview.action !== action ||
      preview.skill !== row.name ||
      !same(preview.sharedBy, row.shared) ||
      !pathMatches
    ) {
      publish(index, { state: "conflict", reason: pathMatches ? "changed" : "path" });
      return interruptedRows(next);
    }
    publish(index, { state: "writing" });
    if (signal.aborted) return;
    const result = await bridge({ kind: "execute", ticket: preview.ticket });
    if (signal.aborted) return;
    if (result.status === "unsupported") {
      publish(index, { state: "failed", message: result.message });
      continue;
    }
    if (result.status === "stale") {
      publish(index, { state: "conflict", reason: "changed" });
      return interruptedRows(next);
    }
    if (result.status !== "applied" || !matchesCenter(target, result.snapshot))
      throw new Error("Unverified");
    const after = result.snapshot;
    if (!verifiedRows(initial, after, next, index)) throw new Error("Unverified");
    current = after;
    onRead(after);
    publish(index, { state: "verified" });
  }
  return next;
}
