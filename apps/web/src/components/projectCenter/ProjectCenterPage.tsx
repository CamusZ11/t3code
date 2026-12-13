import type { ProjectCenterStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpDownIcon,
  CheckIcon,
  ChevronDownIcon,
  Columns3Icon,
  FolderKanbanIcon,
  LaptopIcon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { SidebarInset } from "../ui/sidebar";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { BoardColumn, DeviceIcon, ProjectCard, useStatusOptions } from "./ProjectCard";
import { ProjectDetails, Reconnect } from "./ProjectDetails";
import { ProjectEditor } from "./ProjectEditor";
import { ProjectViews, useCustomProjectTags, type ProjectView } from "./ProjectViews";
import {
  defaultView,
  selectProjects,
  type CenterLocation,
  type ProjectGroup,
} from "./projectCenter.logic";
import { useProjectCenter } from "./useProjectCenter";

const segment =
  "flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-muted/75 p-0.5 [scrollbar-width:none]";
const option =
  "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-transparent px-2 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground aria-pressed:border-border/60 aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs";

export function ProjectCenterPage() {
  const gt = useGT();
  const back = useNavigateToMainApp();
  const primary = usePrimaryEnvironmentId();
  const actions = useProjectCenter();
  const { groups, environments, allowed, pending } = actions;
  const statuses = useStatusOptions();
  const customTags = useCustomProjectTags();
  const [view, setView] = useState<ProjectView>(defaultView);
  const [devices, setDevices] = useState(false);
  const [selected, setSelected] = useState<{ key: string; threadId: string | undefined } | null>(
    null,
  );
  const [editor, setEditor] = useState<{
    group?: ProjectGroup;
    status: ProjectCenterStatus;
  } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Listen for the project search shortcut only while this route is mounted.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented ||
        document.querySelector('[role="dialog"]') ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input,textarea,[contenteditable=true]"))
      )
        return;
      event.preventDefault();
      search.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const tags = [
    ...new Set(
      groups.flatMap((group) => group.locations.flatMap((item) => item.project.center?.tags ?? [])),
    ),
  ];
  const active = groups.filter((group) => !group.archived);
  const scoped = selectProjects(groups, { ...view, status: "all" });
  const results =
    view.status === "all" ? scoped : scoped.filter((group) => group.center.status === view.status);
  const counts = {
    starred: active.filter((group) => group.starred).length,
    multi: active.filter((group) => group.locations.length > 1).length,
    offline: active.filter((group) => group.offline).length,
    archived: groups.length - active.length,
  };
  const online = environments.filter((item) => item.connection.phase === "connected");
  const eligible = online.filter(
    (item) =>
      allowed.has(item.environmentId) && item.serverConfig?.environment.capabilities.projectCenter,
  );
  const initial = view.device
    ? environments.find((item) => item.environmentId === view.device)
    : (eligible.find((item) => item.environmentId === primary) ?? eligible[0]);
  const showDetails = (item: CenterLocation) =>
    setSelected({ key: item.key, threadId: item.latest?.id });
  const selectedGroup = selected
    ? groups.find((g) => g.locations.some((item) => item.key === selected.key))
    : undefined;
  const location = selectedGroup?.locations.find((item) => item.key === selected?.key);
  const details =
    selectedGroup && location
      ? {
          ...selectedGroup,
          target: {
            ...location,
            latest: location.threads.find((t) => t.id === selected?.threadId) ?? location.latest,
          },
        }
      : undefined;
  const addTag = (tag: string) => {
    setSelected(null);
    setView({
      ...view,
      tags: view.tags.includes(tag) ? view.tags.filter((t) => t !== tag) : [...view.tags, tag],
    });
  };
  const openEditor = (status: ProjectCenterStatus) => setEditor({ status });
  const card = (group: ProjectGroup) => (
    <ProjectCard
      key={group.key}
      group={group}
      actions={actions}
      onDetails={showDetails}
      onTag={addTag}
      board={view.layout === "board"}
      onEdit={() => setEditor({ group, status: group.center.status })}
      list={view.layout === "list"}
      draggable={
        view.layout === "board" &&
        !group.archived &&
        !actions.busy &&
        actions.editable(group) &&
        !group.divergent
      }
      onDrag={setDragging}
    />
  );
  const filtered =
    view.search ||
    view.device ||
    view.status !== "all" ||
    view.tags.length > 0 ||
    view.starred ||
    view.multi ||
    view.offline ||
    view.archived;
  const clearFilters = () => setView({ ...defaultView, layout: view.layout, sort: view.sort });
  const layouts = [
    { id: "cards", label: gt`Cards`, Icon: LayoutGridIcon },
    { id: "list", label: gt`List`, Icon: ListIcon },
    { id: "board", label: gt`Board`, Icon: Columns3Icon },
  ] as const;
  const deviceLabel = gt`${{ online: online.length }}/${{ total: environments.length }} online`;
  const placeholder = gt`Search projects, threads or folders`;
  const addLabel = gt`Add project`;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron>
        <FolderKanbanIcon className="size-4 shrink-0 text-muted-foreground" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{gt`Project center`}</h1>
        <div className="flex items-center gap-1 [-webkit-app-region:no-drag]">
          <Button size="sm" variant="ghost-muted" onClick={() => setDevices(true)}>
            <LaptopIcon />
            {deviceLabel}
            <ChevronDownIcon />
          </Button>
          <Button
            size="sm"
            variant="ghost-muted"
            aria-label={gt`Back to chat`}
            onClick={() => void back()}
          >
            <ArrowLeftIcon />
            <span className="hidden sm:inline">{gt`Back to chat`}</span>
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="@container scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-[1480px] flex-col gap-4 px-4 pt-5 pb-10 @2xl:px-7 @2xl:pt-7">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-xl font-semibold">
                <FolderKanbanIcon className="size-5 text-success-foreground" />
                {gt`Project center`}
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                  {results.length}
                </span>
              </h2>
              <p className="mt-1.5 text-xs text-muted-foreground">{gt`${{ active: results.filter((g) => g.center.status === "active").length }} in progress · ${{ multi: results.filter((g) => g.locations.length > 1).length }} on multiple devices`}</p>
            </div>
            <div
              className={cn(
                segment,
                "order-last w-full @2xl:order-none @2xl:ml-auto @2xl:w-auto @2xl:max-w-[48%]",
              )}
            >
              <button
                className={option}
                aria-pressed={!view.device}
                onClick={() => setView({ ...view, device: "" })}
              >{gt`All devices`}</button>
              {environments.map((item) => (
                <button
                  key={item.environmentId}
                  className={option}
                  aria-pressed={item.environmentId === view.device}
                  onClick={() => setView({ ...view, device: item.environmentId })}
                >
                  <DeviceIcon environment={item} />
                  <span className="max-w-36 truncate">{item.label}</span>
                  {item.connection.phase !== "connected" ? (
                    <span
                      aria-label={gt`Offline`}
                      className="size-1.5 rounded-full bg-muted-foreground"
                    />
                  ) : null}
                </button>
              ))}
            </div>
            <span className="[--primary:var(--success-foreground)] [--primary-foreground:white]">
              <Button
                disabled={actions.busy}
                onClick={() => openEditor(view.status === "all" ? "planned" : view.status)}
              >
                <PlusIcon />
                {addLabel}
              </Button>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 @3xl:mt-1 @3xl:gap-3">
            <div className="min-w-0 flex-1 @3xl:mr-auto @3xl:max-w-96">
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput
                  ref={search}
                  aria-label={placeholder}
                  placeholder={placeholder}
                  type="search"
                  value={view.search}
                  onChange={(event) => setView({ ...view, search: event.currentTarget.value })}
                />
                <InputGroupAddon align="inline-end">
                  {view.search ? (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Clear search`}
                      onClick={() => setView({ ...view, search: "" })}
                    >
                      <XIcon />
                    </Button>
                  ) : (
                    <kbd className="hidden text-xs sm:block">/</kbd>
                  )}
                </InputGroupAddon>
              </InputGroup>
            </div>
            <div className={cn(segment, "order-last w-full @3xl:order-none @3xl:w-auto")}>
              {[{ id: "all", label: gt`All` } as const, ...statuses].map((item) => (
                <button
                  key={item.id}
                  className={cn(option, "grow")}
                  aria-pressed={view.status === item.id}
                  onClick={() => setView({ ...view, status: item.id })}
                >
                  {item.label}
                  <span className="text-2xs text-muted-foreground tabular-nums">
                    {item.id === "all"
                      ? scoped.length
                      : scoped.filter((g) => g.center.status === item.id).length}
                  </span>
                </button>
              ))}
            </div>
            <div className={segment}>
              {layouts.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  className={cn(option, "w-7 px-0")}
                  aria-pressed={view.layout === id}
                  aria-label={label}
                  onClick={() => setView({ ...view, layout: id })}
                >
                  <Icon className="size-3.5" />
                </button>
              ))}
            </div>
          </div>
          <ProjectViews
            view={view}
            onChange={setView}
            tags={tags}
            counts={counts}
            onRenameTag={actions.renameTag}
            busy={actions.busy}
          >
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Sort projects`} />
                }
              >
                <ArrowUpDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => setView({ ...view, sort: "recent" })}>
                  {gt`Recent activity`}
                  {view.sort === "recent" ? <CheckIcon /> : null}
                </MenuItem>
                <MenuItem onClick={() => setView({ ...view, sort: "name" })}>
                  {gt`Project name`}
                  {view.sort === "name" ? <CheckIcon /> : null}
                </MenuItem>
              </MenuPopup>
            </Menu>
          </ProjectViews>
          <div className="border-t pt-4">
            {filtered && results.length > 0 ? (
              <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {results.length} / {view.archived ? counts.archived : active.length}
                </span>
                <Button size="xs" variant="ghost-muted" onClick={clearFilters}>
                  <XIcon />
                  {gt`Clear filters`}
                </Button>
              </div>
            ) : null}
            {!results.length ? (
              <div className="flex flex-col items-center gap-3 py-16 text-center">
                <FolderKanbanIcon className="size-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  {groups.length ? gt`No matching projects` : gt`No projects yet`}
                </p>
                {groups.length ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={clearFilters}
                  >{gt`Clear filters`}</Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => openEditor("planned")}>
                    {addLabel}
                  </Button>
                )}
              </div>
            ) : view.layout === "board" ? (
              <div className="grid snap-x grid-cols-[repeat(4,minmax(15rem,1fr))] gap-3 overflow-x-auto pb-2">
                {statuses.map(({ id, label, Icon, color }) => {
                  const column = results.filter((group) => group.center.status === id);
                  return (
                    <BoardColumn
                      key={id}
                      status={id}
                      dragging={!!dragging}
                      onDrop={(status) => {
                        const group = results.find((item) => item.key === dragging);
                        if (group) actions.status(group, status);
                        setDragging(null);
                      }}
                      title={
                        <div className="flex items-center gap-2 px-1 text-sm font-medium">
                          <Icon className={cn("size-4", color)} />
                          {label}
                          <span className="mr-auto text-xs text-muted-foreground">
                            {column.length}
                          </span>
                          {!view.archived ? (
                            <Button
                              size="icon-xs"
                              variant="ghost-muted"
                              disabled={actions.busy}
                              aria-label={gt`Add project to ${{ status: label }}`}
                              onClick={() => openEditor(id)}
                            >
                              <PlusIcon />
                            </Button>
                          ) : null}
                        </div>
                      }
                    >
                      {column.map(card)}
                    </BoardColumn>
                  );
                })}
              </div>
            ) : (
              <div
                className={cn(
                  "grid min-w-0 gap-3.5",
                  view.layout === "cards"
                    ? "grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))]"
                    : "grid-cols-1 gap-2",
                )}
              >
                {results.map(card)}
              </div>
            )}
          </div>
        </div>
      </div>
      {devices ? (
        <Dialog open onOpenChange={setDevices}>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{gt`Devices`}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              {environments.map((env) => (
                <div key={env.environmentId} className="flex items-center gap-2 py-2 text-sm">
                  <DeviceIcon environment={env} />
                  <span className="min-w-0 flex-1 truncate">{env.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {env.connection.phase === "connected" ? gt`Online` : gt`Offline`}
                  </span>
                  <Reconnect environment={env} />
                </div>
              ))}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
      {details && !editor ? (
        <ProjectDetails
          group={details}
          actions={actions}
          onClose={() => setSelected(null)}
          onSelect={showDetails}
          onTag={addTag}
          onEdit={() => setEditor({ group: details, status: details.center.status })}
        />
      ) : null}
      {editor ? (
        <ProjectEditor
          project={
            editor.group ? { ...editor.group.target.project, title: editor.group.title } : undefined
          }
          initialTags={view.tags}
          initialEnvironmentId={initial?.environmentId ?? null}
          initialStatus={editor.status}
          tags={[...new Set([...tags, ...customTags])]}
          onClose={() => setEditor(null)}
          onSave={async (value) => {
            const saved = await actions.submit(value, editor.group);
            if (saved && !editor.group)
              setView({ ...defaultView, layout: view.layout, sort: view.sort });
            return saved;
          }}
        />
      ) : null}
      {pending ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !actions.saving) actions.dismiss();
          }}
        >
          <DialogPopup showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{gt`Could not update project`}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <p
                role="alert"
                className="text-sm wrap-anywhere whitespace-pre-line"
              >{gt`Some changes could not be saved. Remaining folders: ${{
                paths: pending.changes
                  .slice(pending.completed)
                  .map(
                    (c) => c.location.environmentLabel + " · " + c.location.project.workspaceRoot,
                  )
                  .join(", "),
              }}`}</p>
            </DialogPanel>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={actions.saving}
                onClick={actions.dismiss}
              >{gt`Dismiss`}</Button>
              <Button
                disabled={actions.saving}
                onClick={async () => {
                  if (await actions.retry()) setEditor(null);
                }}
              >{gt`Retry`}</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </SidebarInset>
  );
}
