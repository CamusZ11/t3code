import type {
  EnvironmentId,
  ScopedProjectRef,
  SidebarProjectGroupingMode,
} from "@t3tools/contracts";
import {
  buildProjectGroups,
  derivePhysicalProjectKey,
  isPickableProjectMember,
  pickableProjectGroups,
  resolveScratchProjectScopeKey,
  selectGroupDefaultProject,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { msg, type Msg } from "gt-react";

import { m, type MessageResolver } from "./i18n/messages";
import type { Project } from "./types";

export const PROJECT_GROUPING_MODE_LABELS: Record<SidebarProjectGroupingMode, string | Msg> = {
  repository: msg({ context: "sidebar project grouping mode" })`Group by repository`,
  repository_path: msg({ context: "sidebar project grouping mode" })`Group by repository path`,
  separate: msg({ context: "sidebar project grouping mode" })`Keep separate`,
};

export function withProjectGroupingOverride(
  overrides: Readonly<Record<string, SidebarProjectGroupingMode>> | undefined,
  overrideKey: string,
  selection: SidebarProjectGroupingMode | "inherit",
): Record<string, SidebarProjectGroupingMode> {
  const next = { ...overrides };
  if (selection === "inherit") delete next[overrideKey];
  else next[overrideKey] = selection;
  return next;
}

export type EnvironmentPresence = "local-only" | "remote-only" | "mixed";

export interface SidebarProjectGroupMember extends Project {
  physicalProjectKey: string;
  environmentLabel: string | null;
}

export interface SidebarProjectSnapshot extends Project {
  projectKey: string;
  displayName: string;
  groupedProjectCount: number;
  environmentPresence: EnvironmentPresence;
  allRemoteMembersAreDesktopLocal: boolean;
  allRemoteMembersAreWsl: boolean;
  memberProjects: readonly SidebarProjectGroupMember[];
  memberProjectRefs: readonly ScopedProjectRef[];
  remoteEnvironmentLabels: readonly string[];
  pinned: boolean;
  archived: boolean;
}

export function projectGroupsSpanEnvironments(
  groups: ReadonlyArray<Pick<SidebarProjectSnapshot, "memberProjects">>,
): boolean {
  const environmentIds = new Set<EnvironmentId>();
  for (const group of groups) {
    for (const member of group.memberProjects) {
      environmentIds.add(member.environmentId);
      if (environmentIds.size > 1) return true;
    }
  }
  return false;
}

export interface SidebarProjectPickerEntry {
  group: SidebarProjectSnapshot;
  targetProject: SidebarProjectGroupMember;
  isPreferred: boolean;
}

export interface SidebarProjectScope {
  readonly key: string;
  readonly group: SidebarProjectSnapshot;
  readonly project: SidebarProjectGroupMember;
}

const ENVIRONMENT_PROJECT_SCOPE_PREFIX = "\0environment:";

export function sidebarProjectScopeKey(projectKey: string, environmentId: EnvironmentId): string {
  return `${ENVIRONMENT_PROJECT_SCOPE_PREFIX}${environmentId}:${projectKey}`;
}

export function buildSidebarProjectScopes(groups: readonly SidebarProjectSnapshot[]) {
  return pickableProjectGroups(groups).flatMap((group): SidebarProjectScope[] => {
    const byEnvironment = new Map<EnvironmentId, SidebarProjectGroupMember[]>();
    for (const member of group.memberProjects.filter(isPickableProjectMember)) {
      const members = byEnvironment.get(member.environmentId);
      if (members) members.push(member);
      else byEnvironment.set(member.environmentId, [member]);
    }
    return Array.from(byEnvironment, ([environmentId, members]) => ({
      key: sidebarProjectScopeKey(group.projectKey, environmentId),
      group,
      project: selectGroupDefaultProject(members)!,
    }));
  });
}

export function resolveSidebarProjectScopeSelection(input: {
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly scopes: readonly SidebarProjectScope[];
  readonly keys: readonly string[];
  readonly settings?: ProjectGroupingSettings;
  readonly canClearMissingScope?: boolean;
}) {
  const scopeKeys = new Set(input.scopes.map((scope) => scope.key));
  const resolvedKeys = new Set<string>();
  const unresolvedKeys: string[] = [];
  for (const key of input.keys) {
    if (scopeKeys.has(key)) {
      resolvedKeys.add(key);
      continue;
    }
    // During startup a scratch project can gain its canonical group key after its config loads.
    const separator = key.startsWith(ENVIRONMENT_PROJECT_SCOPE_PREFIX)
      ? key.indexOf(":", ENVIRONMENT_PROJECT_SCOPE_PREFIX.length)
      : -1;
    const environmentId =
      separator === -1 ? null : key.slice(ENVIRONMENT_PROJECT_SCOPE_PREFIX.length, separator);
    const groupKey = resolveSidebarProjectScopeKey({
      ...input,
      environmentId,
      key: separator === -1 ? key : key.slice(separator + 1),
      canClearMissingScope: true,
    });
    const matches = input.scopes.filter(
      (scope) =>
        scope.group.projectKey === groupKey &&
        (environmentId === null || scope.project.environmentId === environmentId),
    );
    for (const scope of matches) resolvedKeys.add(scope.key);
    if (matches.length === 0 && input.canClearMissingScope === false) unresolvedKeys.push(key);
  }
  return {
    selected: input.scopes.filter((scope) => resolvedKeys.has(scope.key)),
    unresolvedKeys,
  };
}

export function selectSidebarProjectScopeGroups(
  scopes: readonly SidebarProjectScope[],
): SidebarProjectSnapshot[] {
  const byGroup = new Map<SidebarProjectSnapshot, SidebarProjectScope[]>();
  for (const scope of scopes) {
    const groupScopes = byGroup.get(scope.group);
    if (groupScopes) groupScopes.push(scope);
    else byGroup.set(scope.group, [scope]);
  }
  return Array.from(byGroup, ([group, selected]) => {
    const environments = new Set(selected.map((scope) => scope.project.environmentId));
    const memberProjects = group.memberProjects.filter((project) =>
      environments.has(project.environmentId),
    );
    if (memberProjects.length === group.memberProjects.length) return group;
    const representative = environments.has(group.environmentId) ? group : selected[0]!.project;
    return {
      ...group,
      ...representative,
      memberProjects,
      memberProjectRefs: group.memberProjectRefs.filter((ref) =>
        environments.has(ref.environmentId),
      ),
      groupedProjectCount: memberProjects.length,
    };
  });
}

export function getSidebarProjectSettingsKey(
  group: SidebarProjectSnapshot,
  settings: ProjectGroupingSettings,
  projects: ReadonlyArray<Project>,
  projectRef?: ScopedProjectRef,
): string {
  if (!group.isScratch) return group.projectKey;
  const project =
    group.memberProjects.find(
      (member) =>
        member.environmentId === projectRef?.environmentId && member.id === projectRef.projectId,
    ) ??
    group.memberProjects.find((member) => member.environmentId === projectRef?.environmentId) ??
    group;
  return (
    buildPhysicalToLogicalProjectKeyMap({ projects, settings, primaryEnvironmentId: null }).get(
      derivePhysicalProjectKey(project),
    ) ?? group.projectKey
  );
}

export function resolveSidebarProjectScopeKey(input: {
  readonly groups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly key: string | null;
  readonly environmentId?: string | null;
  readonly settings?: ProjectGroupingSettings;
  readonly canClearMissingScope?: boolean;
}): string | null {
  if (input.key === null) return null;
  const environmentId = input.environmentId ?? null;
  const inEnvironment = (project: Pick<SidebarProjectGroupMember, "environmentId">) =>
    environmentId === null || project.environmentId === environmentId;
  const group =
    input.groups.find(
      (candidate) =>
        candidate.projectKey === input.key && candidate.memberProjects.some(inEnvironment),
    ) ??
    input.groups.find(
      (candidate) =>
        candidate.isScratch &&
        resolveScratchProjectScopeKey(
          input.key,
          candidate.memberProjects.filter(inEnvironment),
          input.settings,
        ) === candidate.projectKey,
    );
  return group?.projectKey ?? (input.canClearMissingScope ? null : input.key);
}

export function resolveSidebarProjectScope(input: {
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly scopes?: readonly SidebarProjectScope[];
  readonly keys: readonly string[];
  readonly settings?: ProjectGroupingSettings;
  readonly canClearMissingScope?: boolean;
}) {
  const { selected, unresolvedKeys } = resolveSidebarProjectScopeSelection({
    ...input,
    scopes: input.scopes ?? buildSidebarProjectScopes(input.groups),
  });
  const projectScopeKeys = selected.map((scope) => scope.key);
  const projectGroups = selectSidebarProjectScopeGroups(selected);
  const scopedProjectKeys =
    projectGroups.length === 0
      ? null
      : new Set(
          projectGroups.flatMap((group) =>
            group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
          ),
        );
  return {
    projectScopeKeys,
    projectGroups,
    scopedProjectKeys,
    pendingProjectScopeKeys: unresolvedKeys,
  };
}

export function buildPhysicalToLogicalProjectKeyMap(input: {
  projects: ReadonlyArray<Project>;
  settings: ProjectGroupingSettings;
  primaryEnvironmentId: EnvironmentId | null;
}): Map<string, string> {
  const mapping = new Map<string, string>();
  const groups = buildProjectGroups({
    projects: input.projects,
    settings: input.settings,
    preferredEnvironmentId: input.primaryEnvironmentId,
  });
  for (const group of groups) {
    for (const member of group.members) {
      mapping.set(member.physicalProjectKey, group.key);
    }
  }
  return mapping;
}

export function buildSidebarProjectSnapshots(
  input: {
    projects: ReadonlyArray<Project>;
    settings: ProjectGroupingSettings;
    groupScratchProjects?: boolean;
    primaryEnvironmentId: EnvironmentId | null;
    resolveEnvironmentLabel: (environmentId: EnvironmentId) => string | null;
    isDesktopLocalEnvironment?: (environmentId: EnvironmentId) => boolean;
    isWslEnvironment?: (environmentId: EnvironmentId) => boolean;
  },
  resolve: MessageResolver = m,
): SidebarProjectSnapshot[] {
  return buildProjectGroups(
    {
      projects: input.projects,
      groupScratchProjects: input.groupScratchProjects ?? false,
      settings: input.settings,
      preferredEnvironmentId: input.primaryEnvironmentId,
    },
    resolve,
  ).map((group): SidebarProjectSnapshot => {
    const members = group.members.map(
      ({ physicalProjectKey, project }): SidebarProjectGroupMember => ({
        ...project,
        physicalProjectKey,
        environmentLabel: input.resolveEnvironmentLabel(project.environmentId),
      }),
    );
    const representative =
      members.find(
        (member) =>
          member.environmentId === group.representative.environmentId &&
          member.id === group.representative.id,
      ) ?? members[0]!;

    const hasLocal =
      input.primaryEnvironmentId !== null &&
      members.some((member) => member.environmentId === input.primaryEnvironmentId);
    const hasRemote =
      input.primaryEnvironmentId !== null
        ? members.some((member) => member.environmentId !== input.primaryEnvironmentId)
        : false;
    const remoteMembers = members.filter(
      (member) =>
        input.primaryEnvironmentId !== null && member.environmentId !== input.primaryEnvironmentId,
    );
    const remoteEnvironmentLabels = remoteMembers
      .flatMap((member) => (member.environmentLabel ? [member.environmentLabel] : []))
      .filter((label, index, labels) => labels.indexOf(label) === index);
    const isDesktopLocal = input.isDesktopLocalEnvironment ?? (() => false);
    const isWsl = input.isWslEnvironment ?? (() => false);
    const allRemoteMembersAreDesktopLocal =
      remoteMembers.length > 0 &&
      remoteMembers.every((member) => isDesktopLocal(member.environmentId));
    const allRemoteMembersAreWsl =
      remoteMembers.length > 0 && remoteMembers.every((member) => isWsl(member.environmentId));

    return {
      ...representative,
      projectKey: group.key,
      displayName: group.label,
      groupedProjectCount: members.length,
      environmentPresence:
        hasLocal && hasRemote ? "mixed" : hasRemote ? "remote-only" : "local-only",
      allRemoteMembersAreDesktopLocal,
      allRemoteMembersAreWsl,
      memberProjects: members,
      memberProjectRefs: group.memberProjectRefs,
      remoteEnvironmentLabels,
      pinned: group.pinned,
      archived: group.archived,
    };
  });
}

export function buildSidebarProjectPickerEntries(input: {
  groups: ReadonlyArray<SidebarProjectSnapshot>;
  preferredProjectRef: ScopedProjectRef | null;
}) {
  const preferredProjectRef = input.preferredProjectRef;
  const entries = input.groups.flatMap((group): SidebarProjectPickerEntry[] => {
    const members = group.memberProjects.filter(isPickableProjectMember);
    const isPreferred = preferredProjectRef
      ? group.memberProjectRefs.some(
          (projectRef) =>
            projectRef.environmentId === preferredProjectRef.environmentId &&
            projectRef.projectId === preferredProjectRef.projectId,
        )
      : false;
    const preferredProject = preferredProjectRef
      ? (members.find(
          (project) =>
            project.environmentId === preferredProjectRef.environmentId &&
            project.id === preferredProjectRef.projectId,
        ) ??
        selectGroupDefaultProject(
          members.filter((project) => project.environmentId === preferredProjectRef.environmentId),
        ))
      : null;
    const targetProject =
      preferredProject ??
      members.find(
        (project) => project.environmentId === group.environmentId && project.id === group.id,
      ) ??
      members[0];
    if (!targetProject) return [];

    return [{ group, targetProject, isPreferred }];
  });
  // The current project leads, even ahead of pinned projects.
  const preferred = entries.find((entry) => entry.isPreferred);
  if (!preferred) return entries;
  return [preferred, ...entries.filter((entry) => entry !== preferred)];
}
