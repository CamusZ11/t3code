import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { ProjectCenterMetadata } from "@t3tools/contracts";
import type { ProjectGroupUpdate } from "~/hooks/useProjectGroupUpdate";
import type { EnvironmentPresentation } from "~/state/environments";
import type { ProjectView } from "./ProjectViews";

export const defaultView: ProjectView = {
  search: "",
  device: "",
  status: "all",
  layout: "cards",
  sort: "recent",
  tags: [],
  starred: false,
  multi: false,
  offline: false,
  archived: false,
};
export const emptyCenter: ProjectCenterMetadata = {
  status: "planned",
  tags: [],
  members: [],
  nextStep: "",
};
export type CenterThread = Pick<
  EnvironmentThreadShell,
  "id" | "projectId" | "environmentId" | "title" | "updatedAt" | "archivedAt" | "branch" | "lineage"
>;
export interface CenterLocation {
  key: string;
  project: EnvironmentProject;
  environmentLabel: string;
  environment: EnvironmentPresentation | undefined;
  online: boolean;
  threads: readonly CenterThread[];
  latest: CenterThread | undefined;
}
export interface ProjectGroup {
  key: string;
  title: string;
  locations: CenterLocation[];
  target: CenterLocation;
  center: ProjectCenterMetadata;
  unresolved: boolean;
  divergent: boolean;
  starred: boolean;
  archived: boolean;
  offline: boolean;
}

export function sameMembers(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

export function projectKey(project: EnvironmentProject) {
  return scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
}

function activity(location: CenterLocation) {
  return location.latest?.updatedAt ?? location.project.updatedAt;
}

function mostRecent(locations: CenterLocation[]) {
  return locations.reduce((a, b) => {
    if (!!a.latest !== !!b.latest) return a.latest ? a : b;
    return activity(b) > activity(a) ? b : a;
  });
}

export function buildGroups(
  projects: readonly EnvironmentProject[],
  threads: readonly CenterThread[],
  hidden: ReadonlySet<string>,
  environments: readonly EnvironmentPresentation[] = [],
): ProjectGroup[] {
  const devices = new Map(environments.map((item) => [item.environmentId, item]));
  const byProject = new Map<string, CenterThread[]>();
  for (const thread of threads) {
    if (
      thread.archivedAt ||
      thread.lineage.relationshipToParent === "subagent" ||
      hidden.has(threadKey(scopeThreadRef(thread.environmentId, thread.id)))
    )
      continue;
    const key = scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
    const list = byProject.get(key) ?? [];
    list.push(thread);
    byProject.set(key, list);
  }
  const byKey = new Map<string, CenterLocation>();
  for (const project of projects) {
    if (project.isScratch) continue;
    const key = projectKey(project);
    const environment = devices.get(project.environmentId);
    const list = byProject.get(key) ?? [];
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    byKey.set(key, {
      key,
      project,
      threads: list,
      latest: list[0],
      environment,
      online: environment?.connection.phase === "connected",
      environmentLabel: environment?.label ?? project.environmentId,
    });
  }
  const grouped = new Set<string>();
  const rows: ProjectGroup[] = [];
  for (const location of byKey.values()) {
    if (grouped.has(location.key)) continue;
    // A remote project cannot opt another directory in without its reciprocal membership.
    const keys = location.project.center?.members ?? [];
    const candidates = keys.flatMap((key) => byKey.get(key) ?? []);
    const linked =
      keys.length > 1 &&
      keys.includes(location.key) &&
      candidates.length === keys.length &&
      new Set(candidates.map((item) => item.project.environmentId)).size === keys.length &&
      candidates.every((item) => sameMembers(item.project.center?.members ?? [], keys));
    const locations = linked ? candidates : [location];
    for (const item of locations) grouped.add(item.key);
    const target = mostRecent(locations);
    const primary = locations[0] ?? location;
    const center = primary.project.center ?? emptyCenter;
    rows.push({
      key: primary.key,
      title: primary.project.title,
      locations,
      target,
      center,
      unresolved: keys.length > 0 && !linked,
      divergent: locations.some(({ project }) => {
        const meta = project.center ?? emptyCenter;
        return (
          meta.status !== center.status ||
          meta.nextStep !== center.nextStep ||
          !sameMembers(meta.tags, center.tags)
        );
      }),
      starred: locations.some((item) => !!item.project.pinnedAt),
      archived: locations.every((item) => !!item.project.archivedAt),
      offline: locations.some((item) => !item.online),
    });
  }
  return rows;
}

export function selectProjects(groups: readonly ProjectGroup[], view: ProjectView) {
  const query = view.search.trim().toLowerCase();
  const result: ProjectGroup[] = [];
  for (const group of groups) {
    if (
      group.archived !== view.archived ||
      (view.starred && !group.starred) ||
      (view.multi && group.locations.length < 2) ||
      (view.offline && !group.offline) ||
      (view.status !== "all" && group.center.status !== view.status) ||
      !view.tags.every((tag) => group.center.tags.includes(tag))
    )
      continue;
    const matches: CenterLocation[] = [];
    for (const item of group.locations) {
      if (view.device && item.project.environmentId !== view.device) continue;
      if (
        !query ||
        [
          group.title,
          item.project.title,
          item.environmentLabel,
          item.project.workspaceRoot,
          group.center.nextStep,
          ...group.center.tags,
        ].some((field) => field.toLowerCase().includes(query))
      )
        matches.push(item);
      else {
        const latest = item.threads.find((thread) => thread.title.toLowerCase().includes(query));
        if (latest) matches.push({ ...item, latest });
      }
    }
    if (matches.length) result.push({ ...group, target: mostRecent(matches) });
  }
  return result.sort((a, b) =>
    view.sort === "name"
      ? a.title.localeCompare(b.title)
      : activity(b.target).localeCompare(activity(a.target)),
  );
}

export function changeMembers(keys: readonly string[], removed: string) {
  const remaining = keys.filter((key) => key !== removed);
  return keys.map((key) => (key === removed || remaining.length < 2 ? [] : remaining));
}

export type Change = { location: CenterLocation; patch: ProjectGroupUpdate };
type ChangeState = "ready" | "saved" | "conflict";

export function changeState(
  { location, patch }: Change,
  current: EnvironmentProject | null,
): ChangeState {
  const original = location.project;
  if (
    !current ||
    projectKey(current) !== location.key ||
    current.workspaceRoot !== original.workspaceRoot
  )
    return "conflict";
  const now = current.center ?? emptyCenter;
  const matches = (applied: boolean) => {
    const center = original.center ?? emptyCenter;
    const intended = applied ? { ...center, ...patch.center } : center;
    return (
      sameMembers(intended.members, now.members) &&
      (patch.center?.tags === undefined || sameMembers(intended.tags, now.tags)) &&
      (patch.center?.status === undefined || intended.status === now.status) &&
      (patch.center?.nextStep === undefined || intended.nextStep === now.nextStep) &&
      (patch.title === undefined || current.title === (applied ? patch.title : original.title)) &&
      (patch.pinned === undefined ||
        !!current.pinnedAt === (applied ? patch.pinned : !!original.pinnedAt)) &&
      (patch.archived === undefined ||
        !!current.archivedAt === (applied ? patch.archived : !!original.archivedAt))
    );
  };
  return matches(true) ? "saved" : matches(false) ? "ready" : "conflict";
}

// Keep the entire originally confirmed batch. A retry must not reinstate a link
// that was revoked on an already written device while the other one was offline.
export async function runChanges<T>(
  changes: readonly T[],
  inspect: (change: T) => ChangeState,
  write: (change: T) => Promise<boolean>,
  completed = 0,
) {
  if (
    changes.some((change, index) => {
      const state = inspect(change);
      return state === "conflict" || (index < completed && state !== "saved");
    })
  )
    return { completed, conflict: true };
  for (const [index, change] of changes.entries()) {
    if (index < completed) continue;
    const state = inspect(change);
    if (state === "conflict") return { completed: index, conflict: true };
    if (state === "ready" && !(await write(change))) return { completed: index, conflict: false };
  }
  return { completed: changes.length, conflict: false };
}
