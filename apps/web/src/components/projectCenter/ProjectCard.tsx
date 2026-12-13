import type { ProjectCenterStatus } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CirclePauseIcon,
  Link2OffIcon,
  MessageSquareIcon,
  PencilLineIcon,
  PlusIcon,
  ServerIcon,
  StarIcon,
  WifiOffIcon,
} from "lucide-react";
import type { EnvironmentPresentation } from "~/state/environments";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { cn } from "~/lib/utils";
import { AppleIcon } from "../Icons";
import { ProjectFavicon } from "../ProjectFavicon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ProjectTag } from "./ProjectViews";
import type { ProjectGroup, CenterLocation } from "./projectCenter.logic";
import type { CenterActions } from "./useProjectCenter";

export function useStatusOptions() {
  const gt = useGT();
  return [
    {
      id: "active",
      label: gt`In progress`,
      Icon: CircleDotIcon,
      color: "text-success-foreground",
    },
    { id: "planned", label: gt`Planned`, Icon: CircleDashedIcon, color: "text-muted-foreground" },
    {
      id: "paused",
      label: gt`Paused`,
      Icon: CirclePauseIcon,
      color: "text-warning-foreground",
    },
    {
      id: "completed",
      label: gt`Completed`,
      Icon: CheckCircle2Icon,
      color: "text-info-foreground",
    },
  ] as const;
}

export function DeviceIcon({ environment }: { environment: EnvironmentPresentation | undefined }) {
  const os = environment?.serverConfig?.environment.platform.os;
  if (os === "darwin") return <AppleIcon className="size-3.5 shrink-0" />;
  if (os === "windows")
    return (
      <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 fill-info" aria-hidden="true">
        <path d="M0 2.2 6.5 1.3v6.2H0zm7.5-1L16 0v7.5H7.5zM0 8.5h6.5v6.2L0 13.8zm7.5 0H16V16l-8.5-1.2z" />
      </svg>
    );
  return <ServerIcon className="size-3.5 shrink-0" />;
}

type GroupProps = { group: ProjectGroup; actions: CenterActions };

export function ProjectStatus({ group, actions }: GroupProps) {
  const gt = useGT();
  const options = useStatusOptions();
  const selected = options.find((item) => item.id === group.center.status) ?? options[1];
  return (
    <Menu>
      <MenuTrigger
        disabled={actions.busy || !actions.editable(group) || group.divergent}
        aria-label={gt`Project status: ${{ status: selected.label }}`}
        render={<Button size="micro" variant="ghost" />}
      >
        <span className={cn("inline-flex items-center gap-1 text-xs", selected.color)}>
          <selected.Icon className="size-3.5" />
          {selected.label}
          <ChevronDownIcon className="size-3 text-muted-foreground/70" />
        </span>
      </MenuTrigger>
      <MenuPopup align="start">
        {options.map(({ id, label, Icon, color }) => (
          <MenuItem key={id} onClick={() => actions.status(group, id)}>
            <Icon className={cn("size-4", color)} />
            {label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
export function ProjectStar({ group, actions }: GroupProps) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      aria-pressed={group.starred}
      aria-label={group.starred ? gt`Unstar project` : gt`Star project`}
      disabled={actions.busy || !actions.canOrganize(group)}
      onClick={() => void actions.star(group)}
    >
      <StarIcon
        className={group.starred ? "fill-warning text-warning" : "text-muted-foreground/70"}
      />
    </Button>
  );
}

export function ProjectCard({
  group,
  actions,
  onDetails,
  onTag,
  onEdit,
  board,
  list,
  draggable,
  onDrag,
}: GroupProps & {
  onDetails: (item: CenterLocation) => void;
  onTag: (tag: string) => void;
  onEdit: () => void;
  board: boolean;
  list: boolean;
  draggable: boolean;
  onDrag: (key: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { target, center, locations } = group;
  const { latest, project } = target;
  const canOpen = target.online && !project.archivedAt && (!!latest || actions.operable(target));
  const hint = latest?.title || center.nextStep || target.environmentLabel;
  return (
    <article
      data-project-center-card={group.key}
      draggable={draggable}
      onDragStart={(event) => {
        event.dataTransfer.setData("application/x-t3-project", group.key);
        event.dataTransfer.effectAllowed = "move";
        onDrag(group.key);
      }}
      onDragEnd={() => onDrag(null)}
      className={cn(
        "group/project flex min-w-0 flex-col rounded-xl border border-border bg-background px-4 pt-3.5 pb-2.5 transition-colors hover:border-muted-foreground/45",
        board && "px-2.5",
        draggable && "cursor-grab active:cursor-grabbing",
        list &&
          "@3xl:grid @3xl:grid-cols-[minmax(12rem,1.3fr)_minmax(6rem,1fr)_minmax(15rem,auto)] @3xl:items-center @3xl:gap-4 @3xl:py-2.5",
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md text-left"
            onClick={() => onDetails(target)}
          >
            <ProjectFavicon project={project} className="size-8 shrink-0 rounded-lg" />
            <span className="truncate text-sm font-semibold">{group.title}</span>
            {group.unresolved || group.divergent ? (
              <Link2OffIcon
                className="size-3.5 shrink-0 text-warning-foreground"
                aria-label={gt`Check linked folders`}
              />
            ) : null}
          </button>
          <ProjectStar group={group} actions={actions} />
        </div>
        <button
          type="button"
          onClick={() => (canOpen && latest ? actions.open(target) : onDetails(target))}
          className={cn(
            "mt-3 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded text-left text-xs text-muted-foreground hover:text-foreground",
            list && "@3xl:mt-1.5",
          )}
        >
          {latest ? (
            <MessageSquareIcon className="size-3.5 shrink-0" />
          ) : (
            <PencilLineIcon className="size-3.5 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">{hint}</span>
          {latest ? (
            <time className="shrink-0 text-2xs" dateTime={latest.updatedAt}>
              {formatRelativeTimeLabel(latest.updatedAt, undefined, m)}
            </time>
          ) : null}
        </button>
      </div>
      <div className={cn("my-3 flex min-h-6 flex-wrap items-center gap-1.5", list && "@3xl:my-0")}>
        {!center.tags.length && actions.editable(group) && !group.divergent ? (
          <Button variant="ghost-muted" size="xs-pill" disabled={actions.busy} onClick={onEdit}>
            <PlusIcon />
            {gt`Add tag`}
          </Button>
        ) : null}
        {center.tags.slice(0, 3).map((tag) => (
          <ProjectTag key={tag} tag={tag} onClick={() => onTag(tag)} />
        ))}
        {center.tags.length > 3 ? (
          <Button size="micro" variant="ghost-muted" onClick={() => onDetails(target)}>
            +{center.tags.length - 3}
          </Button>
        ) : null}
      </div>
      <div
        className={cn(
          "mt-auto flex min-w-0 flex-wrap items-center justify-between gap-1 border-t border-border pt-2",
          list && "@3xl:mt-0 @3xl:border-0 @3xl:pt-0",
        )}
      >
        <ProjectStatus group={group} actions={actions} />
        <div className="ml-auto flex min-w-0 items-center gap-0.5">
          {locations.slice(0, 3).map((item) => (
            <SharedTooltipTrigger
              key={item.key}
              label={item.environmentLabel}
              render={
                <button
                  type="button"
                  aria-label={item.environmentLabel}
                  onClick={() => onDetails(item)}
                  className={cn(
                    "relative grid size-6 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-muted",
                    item.key === target.key && locations.length > 1 && "bg-muted",
                    !item.online && "text-muted-foreground",
                  )}
                />
              }
            >
              <DeviceIcon environment={item.environment} />
              <span
                className={cn(
                  "absolute right-px bottom-0.5 size-1.5 rounded-full ring-1 ring-background",
                  item.online ? "bg-success" : "bg-muted-foreground",
                )}
              />
            </SharedTooltipTrigger>
          ))}
          {locations.length > 3 ? (
            <button
              type="button"
              className="cursor-pointer text-xs text-muted-foreground"
              onClick={() => onDetails(target)}
            >
              +{locations.length - 3}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => (canOpen ? actions.open(target) : onDetails(target))}
            className={cn(
              "ml-1 flex min-h-7 min-w-0 cursor-pointer items-center gap-1 rounded text-xs whitespace-nowrap font-medium hover:underline",
              canOpen ? "text-success-foreground" : "text-muted-foreground",
            )}
          >
            {canOpen ? (
              latest ? (
                <>
                  {gt`Continue`}
                  {!board ? <ArrowUpRightIcon className="size-3.5" /> : null}
                </>
              ) : (
                <>
                  {gt`New thread`}
                  {!board ? <PlusIcon className="size-3.5" /> : null}
                </>
              )
            ) : !target.online ? (
              <>
                <span className="truncate">{gt`${{ device: target.environmentLabel }} offline`}</span>
                <WifiOffIcon className="size-3.5 shrink-0" />
              </>
            ) : (
              gt`Details`
            )}
          </button>
        </div>
      </div>
    </article>
  );
}

export function BoardColumn({
  status,
  title,
  children,
  dragging,
  onDrop,
}: {
  status: ProjectCenterStatus;
  title: React.ReactNode;
  children: React.ReactNode;
  dragging: boolean;
  onDrop: (status: ProjectCenterStatus) => void;
}) {
  return (
    <section
      onDragOver={(e) => {
        if (dragging) e.preventDefault();
      }}
      onDrop={(e) => {
        if (dragging) {
          e.preventDefault();
          onDrop(status);
        }
      }}
      className={cn(
        "flex min-h-52 min-w-0 snap-start flex-col gap-2.5 rounded-xl bg-muted/45 p-2",
        dragging && "outline-1 outline-dashed outline-success/50",
      )}
    >
      {title}
      {children}
    </section>
  );
}
