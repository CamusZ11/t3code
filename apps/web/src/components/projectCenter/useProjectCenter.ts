import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope, type ProjectCenterStatus } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import {
  reportProjectFailure,
  useProjectGroupUpdate,
  type ProjectGroupUpdate,
} from "~/hooks/useProjectGroupUpdate";
import { newProjectId } from "~/lib/utils";
import {
  readProject,
  useHiddenThreadKeys,
  useProjects,
  useQuietThreadShells,
} from "~/state/entities";
import { readEnvironment, useEnvironments } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope, useEnvironmentsWithScope } from "~/state/session";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { toastManager } from "../ui/toast";
import type { ProjectEditorValue } from "./ProjectEditor";
import {
  buildGroups,
  changeMembers,
  emptyCenter,
  changeState,
  type Change,
  runChanges,
  sameMembers,
  type CenterLocation,
  type ProjectGroup,
} from "./projectCenter.logic";

type Batch = {
  changes: readonly Change[];
  completed?: number;
  afterSave?: (() => void) | undefined;
};

function inspect(change: Change) {
  const { location, patch } = change;
  const { environmentId, id } = location.project;
  const env = readEnvironment(environmentId);
  const capabilities = env?.serverConfig?.environment.capabilities;
  if (
    env?.connection.phase !== "connected" ||
    !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
    (patch.center && !capabilities?.projectCenter) ||
    ((patch.pinned !== undefined || patch.archived !== undefined) &&
      !capabilities?.projectOrganization)
  )
    return "conflict";
  return changeState(change, readProject(scopeProjectRef(environmentId, id)));
}

function targets(locations: readonly CenterLocation[]) {
  return locations
    .map((item) => `${item.environmentLabel} · ${item.project.workspaceRoot}`)
    .join("\n");
}

export function useProjectCenter() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const allowed = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const groups = buildGroups(
    useProjects(),
    useQuietThreadShells(),
    useHiddenThreadKeys(),
    environments,
  );
  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const create = useOrchestrationCommand(projectEnvironment.create, { reportFailure: false });
  const navigate = useNavigate();
  const newThread = useNewThreadHandler();
  const [pending, setPending] = useState<Batch | null>(null);
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);

  const save = async (batch: Batch) => {
    if (locked.current || (pending && pending !== batch)) return false;
    locked.current = true;
    setSaving(true);
    try {
      const { completed, conflict } = await runChanges(
        batch.changes,
        inspect,
        async ({ location, patch }) => {
          const result = await updateProjectGroup(
            [{ ...location.project, environmentLabel: location.environmentLabel }],
            patch,
            gt`Could not update project`,
          );
          return result._tag === "Success";
        },
        batch.completed,
      );
      if (completed < batch.changes.length) {
        if (pending || completed > 0 || (!conflict && batch.changes.length > 1))
          setPending({ ...batch, completed });
        if (conflict)
          toastManager.add({
            type: "error",
            title: gt`Check the connection, permissions and current project details before trying again.`,
          });
        return false;
      }
      setPending(null);
      batch.afterSave?.();
      return true;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  };
  const operable = (item: CenterLocation) => item.online && allowed.has(item.project.environmentId);
  const writable = (item: CenterLocation) =>
    operable(item) && !!item.environment?.serverConfig?.environment.capabilities.projectCenter;
  const editable = (group: ProjectGroup) => !group.unresolved && group.locations.every(writable);
  const canOrganize = (group: ProjectGroup) =>
    !group.unresolved &&
    group.locations.every(operable) &&
    canOrganizeProjectGroup(
      group.locations.map((item) => ({ ...item.project, environmentLabel: item.environmentLabel })),
    );
  const change = (group: ProjectGroup, patch: ProjectGroupUpdate) =>
    save({ changes: group.locations.map((location) => ({ location, patch })) });
  const status = (group: ProjectGroup, value: ProjectCenterStatus) => {
    if (editable(group) && !group.divergent && group.center.status !== value)
      void change(group, { center: { status: value } });
  };
  const archive = async (group: ProjectGroup) => {
    if (
      !group.archived &&
      !(await requestConfirmDialog(
        gt`Archive these projects? Folders and conversations will be kept.\n${{ paths: targets(group.locations) }}`,
      ))
    )
      return;
    await change(group, { archived: !group.archived });
  };
  const link = async (group: ProjectGroup, item: CenterLocation) => {
    const locations = [...group.locations, item];
    if (
      group.unresolved ||
      group.divergent ||
      item.project.center?.members.length ||
      new Set(locations.map((loc) => loc.project.environmentId)).size !== locations.length ||
      locations.length > 32
    )
      return;
    if (
      !(await requestConfirmDialog(
        gt`Link these folders? The added project will adopt the current status, tags and next step. Files and conversations stay on each device.\n${{ paths: targets(locations) }}`,
      ))
    )
      return;
    const members = locations.map((loc) => loc.key);
    await save({
      changes: locations.map((location) => ({
        location,
        patch: { center: { ...group.center, members } },
      })),
    });
  };
  const unlink = async (group: ProjectGroup, item: CenterLocation) => {
    const question = group.unresolved
      ? gt`Clear the incomplete link on this device? Other devices keep their own settings. Folders and conversations stay in place.\n${{ path: targets([item]) }}`
      : gt`Unlink this folder? Its project, files, conversations and current details will be kept.\n${{ path: targets([item]) }}`;
    if (!(await requestConfirmDialog(question))) return;
    const lists = changeMembers(
      group.locations.map((loc) => loc.key),
      item.key,
    );
    await save({
      changes: group.locations.map((location, index) => ({
        location,
        patch: { center: { members: lists[index] ?? [] } },
      })),
    });
  };
  const sync = async (group: ProjectGroup, item: CenterLocation) => {
    if (
      !editable(group) ||
      !(await requestConfirmDialog(
        gt`Use the status, tags and next step from ${{ device: item.environmentLabel }} for every linked folder?\n${{ paths: targets(group.locations) }}`,
      ))
    )
      return;
    await change(group, { center: item.project.center ?? emptyCenter });
  };
  const renameTag = async (oldTag: string, newTag: string, afterSave: () => void) => {
    const changes = groups.flatMap((group) =>
      group.locations.flatMap((location) => {
        const tags = location.project.center?.tags ?? [];
        return tags.includes(oldTag)
          ? [
              {
                location,
                patch: {
                  center: {
                    tags: [...new Set(tags.map((tag) => (tag === oldTag ? newTag : tag)))],
                  },
                },
              },
            ]
          : [];
      }),
    );
    if (
      !changes.length ||
      !(await requestConfirmDialog(
        gt`Rename “${{ oldTag }}” to “${{ newTag }}” in the following folders?\n${{ paths: targets(changes.map((c) => c.location)) }}`,
      ))
    )
      return false;
    return save({ changes, afterSave });
  };
  const submit = async (data: ProjectEditorValue, group?: ProjectGroup) => {
    const { environmentId, workspaceRoot, title, status, tags, nextStep } = data;
    if (group) {
      const rename = title !== group.title;
      const center = {
        ...(status !== group.center.status ? { status } : {}),
        ...(!sameMembers(tags, group.center.tags) ? { tags } : {}),
        ...(nextStep !== group.center.nextStep ? { nextStep } : {}),
      };
      const changes = group.locations.flatMap((location) => {
        return rename || Object.keys(center).length
          ? [{ location, patch: { ...(rename ? { title } : {}), center } }]
          : [];
      });
      return save({ changes });
    }
    const result = await create({
      environmentId,
      input: {
        projectId: newProjectId(),
        title,
        workspaceRoot,
        createWorkspaceRootIfMissing: false,
        defaultModelSelection: null,
        center: { status, tags, nextStep, members: [] },
      },
    });
    reportProjectFailure(gt`Failed to add project`, result);
    return result._tag === "Success";
  };
  const open = (item: CenterLocation, startNew = false) => {
    if (item.latest && !startNew) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(item.latest.environmentId, item.latest.id)),
      });
    } else if (operable(item) && !item.project.archivedAt) {
      void newThread(scopeProjectRef(item.project.environmentId, item.project.id));
    }
  };
  return {
    groups,
    environments,
    allowed,
    saving,
    busy: saving || !!pending,
    pending,
    retry: () => pending && save(pending),
    dismiss: () => setPending(null),
    operable,
    writable,
    editable,
    canOrganize,
    status,
    archive,
    link,
    unlink,
    sync,
    renameTag,
    submit,
    open,
    star: (group: ProjectGroup) => change(group, { pinned: !group.starred }),
  };
}
export type CenterActions = ReturnType<typeof useProjectCenter>;
