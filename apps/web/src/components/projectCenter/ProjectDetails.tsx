import { useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckIcon,
  GitBranchIcon,
  Link2Icon,
  Link2OffIcon,
  MessageSquareIcon,
  PencilLineIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";
import { environmentCatalog } from "~/connection/catalog";
import { cn } from "~/lib/utils";
import type { EnvironmentPresentation } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { DeviceIcon, ProjectStar, ProjectStatus } from "./ProjectCard";
import { ProjectTag } from "./ProjectViews";
import type { CenterLocation, ProjectGroup } from "./projectCenter.logic";
import type { CenterActions } from "./useProjectCenter";

export function Reconnect({ environment }: { environment: EnvironmentPresentation | undefined }) {
  const gt = useGT();
  const retry = useAtomCommand(environmentCatalog.retryNow);
  if (
    !environment?.entry.enabled ||
    environment.connection.phase === "unsupported" ||
    environment.connection.phase === "connected"
  )
    return null;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={environment.connection.phase === "connecting"}
      onClick={() => void retry(environment.environmentId)}
    >{gt`Reconnect`}</Button>
  );
}

export function ProjectDetails({
  group,
  actions,
  onSelect,
  onClose,
  onEdit,
  onTag,
}: {
  group: ProjectGroup;
  actions: CenterActions;
  onSelect: (item: CenterLocation) => void;
  onClose: () => void;
  onEdit: () => void;
  onTag: (tag: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [linking, setLinking] = useState(false);
  const { target, locations } = group;
  const meta = target.project.center ?? group.center;
  const { latest, project, environment } = target;
  const canWrite = !actions.busy && actions.editable(group);
  const candidates = actions.groups.filter(
    (row) =>
      !row.unresolved &&
      !row.archived &&
      row.locations.length === 1 &&
      !locations.some((loc) => loc.project.environmentId === row.target.project.environmentId),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="flex min-w-0 items-center gap-2.5">
              <ProjectFavicon project={project} className="size-7 shrink-0 rounded-lg" />
              <span className="truncate">{group.title}</span>
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <ProjectStatus group={{ ...group, center: meta }} actions={actions} />
              <ProjectStar group={group} actions={actions} />
              <div className="ml-auto">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canWrite || group.divergent}
                  onClick={onEdit}
                >
                  <PencilLineIcon />
                  {gt`Edit project`}
                </Button>
              </div>
            </div>
            {meta.tags.length ? (
              <div className="flex flex-wrap gap-1.5">
                {meta.tags.map((tag) => (
                  <ProjectTag key={tag} tag={tag} onClick={() => onTag(tag)} />
                ))}
              </div>
            ) : null}
            {meta.nextStep ? (
              <div>
                <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{gt`Next step`}</h3>
                <p className="text-sm wrap-anywhere whitespace-pre-wrap">{meta.nextStep}</p>
              </div>
            ) : null}
            {group.unresolved || group.divergent || !actions.editable(group) ? (
              <div
                role="status"
                className="flex flex-col items-start gap-2 rounded-md bg-warning-surface p-3 text-xs leading-5 text-warning-foreground"
              >
                {group.unresolved
                  ? gt`The linked folders do not agree. Reconnect missing devices or clear this link to manage this folder separately.`
                  : group.divergent
                    ? gt`Project details differ. Select the folder to use as the source, then sync again.`
                    : group.offline
                      ? gt`Connect all project devices to edit shared details.`
                      : gt`Editing requires project access and a server with Project Center support.`}
                {group.divergent ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canWrite}
                    onClick={() => void actions.sync(group, target)}
                  >{gt`Sync from ${{ device: target.environmentLabel }}`}</Button>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{gt`Working folders`}</h3>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={
                    !canWrite || group.divergent || locations.length >= 32 || group.archived
                  }
                  onClick={() => setLinking(!linking)}
                >
                  <Link2Icon />
                  {linking ? gt`Cancel` : gt`Link folder`}
                </Button>
              </div>
              {linking ? (
                <div className="flex max-h-52 flex-col gap-1 overflow-auto rounded-lg border p-2">
                  {candidates.length ? (
                    candidates.map(({ target: item }) => (
                      <button
                        type="button"
                        key={item.key}
                        className="cursor-pointer rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:cursor-default disabled:opacity-50"
                        disabled={!canWrite || !actions.writable(item)}
                        onClick={() => {
                          setLinking(false);
                          void actions.link(group, item);
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <DeviceIcon environment={item.environment} />
                          {item.environmentLabel} · {item.project.title}
                        </span>
                        <span className="block font-mono text-xs wrap-anywhere text-muted-foreground">
                          {item.project.workspaceRoot}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="p-1 text-xs text-muted-foreground">{gt`Add a project on another device first, then link its folder here.`}</p>
                  )}
                </div>
              ) : null}
              {locations.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  aria-pressed={item.key === target.key}
                  onClick={() => onSelect(item)}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border p-3 text-left text-xs",
                    item.key === target.key ? "border-success bg-success/5" : "hover:bg-muted/50",
                  )}
                >
                  <span className="mt-0.5">
                    <DeviceIcon environment={item.environment} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="flex items-center gap-2">
                      <strong className="truncate font-semibold">{item.environmentLabel}</strong>
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          item.online ? "bg-success" : "bg-muted-foreground",
                        )}
                      />
                      <span className="shrink-0 text-muted-foreground">
                        {item.online ? gt`Online` : gt`Offline`}
                      </span>
                    </span>
                    <span className="font-mono wrap-anywhere text-muted-foreground">
                      {item.project.workspaceRoot}
                    </span>
                    {item.latest?.branch ? (
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <GitBranchIcon className="size-3" />
                        <span className="truncate">{item.latest.branch}</span>
                      </span>
                    ) : null}
                  </span>
                  {item.key === target.key ? (
                    <CheckIcon className="size-4 shrink-0 text-success-foreground" />
                  ) : null}
                </button>
              ))}
            </div>
            {latest ? (
              <button
                type="button"
                onClick={() => actions.open(target)}
                className="flex min-w-0 cursor-pointer items-center gap-2 rounded text-left text-sm hover:underline"
              >
                <MessageSquareIcon className="size-3.5 shrink-0" />
                <span className="flex-1 truncate">{latest.title}</span>
                <time className="text-xs text-muted-foreground">
                  {formatRelativeTimeLabel(latest.updatedAt, undefined, m)}
                </time>
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`No recent conversation available for this folder.`}</p>
            )}
            <div className="flex flex-wrap justify-between gap-1">
              {locations.length > 1 || group.unresolved ? (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  disabled={actions.busy || !locations.every(actions.writable)}
                  onClick={() => void actions.unlink(group, target)}
                >
                  <Link2OffIcon />
                  {group.unresolved ? gt`Clear link` : gt`Unlink folder`}
                </Button>
              ) : null}
              <div className="ml-auto">
                <Button
                  size="sm"
                  variant="ghost-muted"
                  disabled={actions.busy || !actions.canOrganize(group)}
                  onClick={() => void actions.archive(group)}
                >
                  {group.archived ? (
                    <>
                      <ArchiveRestoreIcon />
                      {gt`Restore project`}
                    </>
                  ) : (
                    <>
                      <ArchiveIcon />
                      {gt`Archive project`}
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          {!target.online ? (
            <Reconnect environment={environment} />
          ) : !project.archivedAt ? (
            <Button
              variant={latest ? "outline" : "default"}
              disabled={!actions.operable(target)}
              onClick={() => actions.open(target, true)}
            >
              <PlusIcon />
              {gt`New thread`}
            </Button>
          ) : null}
          {latest ? (
            <Button onClick={() => actions.open(target)}>
              <DeviceIcon environment={environment} />
              {target.online ? gt`Continue thread` : gt`View thread`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
