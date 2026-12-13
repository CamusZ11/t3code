import {
  type SkillManagerBridge,
  type AgentToolsSkill,
  type SkillManagerResult,
  type SkillManagerSnapshot,
  type SkillManagerTarget,
} from "@t3tools/contracts";
import { matchingSkillProjects } from "./skillProject.logic";
import { useNavigate } from "@tanstack/react-router";
import { SkillDeleteDialog } from "./SkillDeleteDialog";
import { SkillCopyDialog } from "./SkillCopyDialog";
import { SkillBatch } from "./SkillBatch";
import { SkillLibrarySync } from "./SkillLibrarySync";
import { useGT, useMessages } from "gt-react";
import {
  BlocksIcon,
  BoxesIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  ClockIcon,
  FileDiffIcon,
  FileTextIcon,
  FolderOpenIcon,
  Layers3Icon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { AgentMark, SkillGlobalIcons, useSkillGlobal } from "./SkillGlobal";
import { SharedTooltipProvider, SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { showAnchoredCopyErrorToast } from "../ui/anchoredCopyToast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { Switch } from "../ui/switch";
import { Badge } from "../ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import {
  filterCards,
  libraryCards,
  projectCards,
  removableDeployments,
  type SkillCardData,
} from "./skillManager.logic";
import { SkillOperation } from "./SkillOperation";

type Detail = { card: SkillCardData; markdown: string | null; failure?: string };
type Preview = Extract<SkillManagerResult, { status: "preview" }>;
type Operation = { card: SkillCardData; action: Preview["action"] | "compare" | "delete" };
export interface SkillView {
  query: string;
  tag: string;
  preset: string;
  agent: string;
  state: string;
  list: boolean;
}

function targetKey(target: SkillManagerTarget) {
  return JSON.stringify([
    target.environmentId,
    target.bindingId,
    target.platform,
    target.machine,
    target.projectId,
    target.projectPath,
  ]);
}

export function SkillWorkspace({
  views,
  bridge,
  target,
  title,
  offline = false,
}: {
  readonly bridge: SkillManagerBridge;
  readonly target: SkillManagerTarget;
  readonly title: string;
  readonly offline?: boolean;
  readonly views?: Map<string, SkillView>;
}) {
  const gt = useGT();
  const [data, setData] = useState<SkillManagerSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [inspection, setInspection] = useState({ offline, force: false, target, loadCache: true });
  const generation = useRef(0);
  const key = targetKey(target);
  const [saved] = useState(() => views?.get(key));
  const [query, setQuery] = useState(saved?.query ?? "");
  const [tag, setTag] = useState(saved?.tag ?? "");
  const [preset, setPreset] = useState(saved?.preset ?? "");
  const [agent, setAgent] = useState(saved?.agent ?? "");
  const [state, setState] = useState(saved?.state ?? "all");
  const [list, setList] = useState(saved?.list ?? false);
  const saveView = useStableCallback(() => {
    views?.set(key, { query, tag, preset, agent, state, list });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- save only the outgoing target's latest controls in the page session.
  useEffect(() => saveView, [saveView]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [readAt, setReadAt] = useState("");
  const [receipt, setReceipt] = useState<{
    preview: Preview;
    path: string | undefined;
    projectId?: string | undefined;
  } | null>(null);
  const [showAgents, setShowAgents] = useState(false);
  const [searchLibrary, setSearchLibrary] = useState("");
  const [picker, setPicker] = useState(false);
  const [updatedCopy, setUpdatedCopy] = useState<string | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  if (inspection.offline !== offline) {
    setInspection({ offline, force: !offline, target, loadCache: offline && !data });
    setBusy(!offline || !data);
    setError(offline ? gt`T3 is offline. Reconnect to make changes.` : null);
    setOperation(null);
    setUpdatedCopy(null);
    setPicker(false);
    setDetail(null);
    setShowAgents(false);
  }
  const navigate = useNavigate();
  const projects = useProjects();
  const discoveryRoot = target.projectPath ?? receipt?.preview.project.path;
  const candidates = matchingSkillProjects(projects, target, discoveryRoot);
  const mappedProject = receipt?.projectId
    ? candidates.find((project) => project.id === receipt.projectId)
    : candidates.length === 1
      ? candidates[0]
      : undefined;
  const discovery = useEnvironmentQuery(
    mappedProject && !offline
      ? serverEnvironment.toolsList({
          environmentId: mappedProject.environmentId,
          input: { projectId: mappedProject.id },
        })
      : null,
    useMessages(),
  );
  const central = !target.projectPath;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the selected Infra device and project snapshot with its desktop CLI session.
  useEffect(() => {
    if (offline && !inspection.loadCache && !inspection.force) return;
    const sequence = ++generation.current;
    let acceptCache = inspection.loadCache;
    const timeout = window.setTimeout(
      () => {
        if (sequence !== generation.current) return;
        setBusy(false);
        setError(gt`Still waiting for the device. Retry to start a fresh check.`);
      },
      // SSH, inventory and project reads have separate deadlines. Keep accepting late replies.
      offline && !inspection.force ? 5000 : 420000,
    );
    if (acceptCache) {
      void bridge({ kind: "cached", target: inspection.target })
        .catch(() => null)
        .then((result) => {
          if (sequence !== generation.current || !acceptCache) return;
          if (result?.status === "cached" && targetKey(result.snapshot.target) === key) {
            setReadAt(new Date(result.readAt).toLocaleString());
            setData(result.snapshot);
          }
          if (offline) {
            window.clearTimeout(timeout);
            setBusy(false);
            setError(gt`T3 is offline. Reconnect to make changes.`);
          }
        });
    }
    if (!offline || inspection.force)
      void bridge({ kind: "inspect", target: inspection.target, force: inspection.force })
        .catch((): SkillManagerResult => ({
          status: "error",
          message: gt`The skill library could not be reached.`,
        }))
        .then((result) => {
          if (sequence !== generation.current) return;
          window.clearTimeout(timeout);
          setBusy(false);
          if (result.status === "snapshot" && targetKey(result.snapshot.target) === key) {
            acceptCache = false;
            setReadAt(new Date(result.readAt ?? Date.now()).toLocaleString());
            setData(result.snapshot);
            setError(offline ? gt`T3 is offline. Reconnect to make changes.` : null);
          } else {
            const code =
              result.status === "snapshot"
                ? "identity_mismatch"
                : "code" in result
                  ? result.code
                  : undefined;
            if (code === "identity_mismatch") {
              acceptCache = false;
              setData(null);
              setDetail(null);
            }
            const reasons = {
              ssh_connect: gt`Could not connect over SSH. Check the device and its SSH settings.`,
              ssh_disconnected: gt`The SSH connection was interrupted. Reconnect and retry.`,
              identity_mismatch: gt`The connected device does not match the selected device. Check the device binding.`,
              cli_unavailable: gt`Infra CLI is unavailable. Check its installation on the selected device.`,
              inventory_invalid: gt`The device returned an unreadable skill list. Check the Infra CLI version.`,
            };
            setError(
              code
                ? reasons[code]
                : "message" in result &&
                    result.message &&
                    !result.message.startsWith("Unable to read or safely change this target")
                  ? result.message
                  : gt`Check the device connection and Infra CLI, then retry.`,
            );
          }
        });
    return () => {
      generation.current++;
      window.clearTimeout(timeout);
    };
  }, [bridge, inspection, gt, offline, key]);
  const cards = data
    ? central
      ? libraryCards(data.library)
      : projectCards(data.projectSkills, data.library)
    : [];
  const inventory = agent
    ? filterCards(cards, { query: "", tag: "", preset: "", state: "all", agent })
    : cards;
  const shown = filterCards(inventory, { query, tag, preset, state, agent: "" });
  const visible = new Set(shown.map((card) => card.key));
  const available =
    data?.library.filter((skill) =>
      [skill.name, skill.description, ...skill.tags]
        .join(" ")
        .toLowerCase()
        .includes(searchLibrary.trim().toLowerCase()),
    ) ?? [];
  const unregistered = !central && data && !data.project;
  const fallback = !offline && !central && (unregistered || (!data && error));
  const count = fallback ? discovery.data?.skills.length : data ? cards.length : undefined;
  const tags = [...new Set(cards.flatMap((card) => card.tags))].toSorted();
  const selectedCount = cards.filter((card) => card.enabled).length;
  function markUnavailable(message: string) {
    setOperation(null);
    setUpdatedCopy(null);
    setError(message);
    setReceipt(null);
  }
  function refresh() {
    setUpdatedCopy(null);
    setReceipt(null);
    setBusy(true);
    setInspection({ offline, target, force: true, loadCache: false });
    if (!offline) discovery.refresh();
  }
  async function showDetail(card: SkillCardData) {
    if (locked && card.id) {
      setDetail({
        card,
        markdown: null,
        failure: gt`Connect to the device to read the full instructions.`,
      });
      return;
    }
    setDetail({ card, markdown: null });
    if (!card.id) return;
    const sequence = generation.current;
    const result = await bridge({ kind: "detail", target, skillId: card.id }).catch(() => null);
    if (sequence !== generation.current) return;
    if (!result || result.status === "error" || result.status === "uncertain") {
      setError(result?.message ?? gt`Unable to read the central skill.`);
      setReceipt(null);
    }
    setDetail((current) =>
      current?.card.key !== card.key
        ? current
        : result?.status === "detail"
          ? { ...current, markdown: result.markdown }
          : {
              ...current,
              failure:
                result && "message" in result
                  ? result.message
                  : gt`Unable to read the central skill.`,
            },
    );
  }
  const statuses: Record<string, string> = {
    all: gt`All`,
    enabled: gt`Enabled`,
    disabled: gt`Disabled`,
    local: gt`Project only`,
    changed: gt`Modified`,
    pending: gt`Pending verification`,
  };
  const readOnly = offline || busy || error !== null;
  const global = useSkillGlobal({
    bridge,
    target,
    data,
    locked: readOnly,
    onUnavailable: markUnavailable,
    onApplied(snapshot) {
      generation.current++;
      setData(snapshot);
      setReceipt(null);
      setReadAt(new Date().toLocaleString());
    },
  });
  const locked = readOnly || global.pending !== null;
  const openDetail = useStableCallback(showDetail);
  const refreshing = (busy && inspection.force) || global.pending !== null;
  return (
    <div className="@container min-h-0 flex-1 overflow-auto scrollbar-gutter-both">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
              <span className="text-success">
                {central ? (
                  <Layers3Icon className="size-6" />
                ) : (
                  <FolderOpenIcon className="size-6" />
                )}
              </span>
              {title}
              {count !== undefined && <Badge variant="secondary">{count}</Badge>}
            </h2>
            <p className="mt-1 break-all text-xs text-muted-foreground">
              {data?.machine ?? target.machine}
              {target.projectPath && (
                <>
                  {" · "}
                  {data?.project?.path ?? target.projectPath}
                </>
              )}
              {(data || fallback) && (
                <>
                  {" · "}
                  {fallback
                    ? gt`Read only`
                    : central
                      ? gt`${{ count: selectedCount }} globally deployed skills`
                      : gt`${{ count: selectedCount }} enabled`}
                </>
              )}
              {data && busy && !error && (
                <> · {gt`Read only · Last read ${{ time: readAt }} · Checking for updates…`}</>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {central && data && (
              <SkillBatch
                key={key}
                bridge={bridge}
                snapshot={data}
                locked={locked || !data.capabilities.global}
                onRead={(result, readAt) => {
                  generation.current++;
                  setData(result);
                  setReadAt(new Date(readAt ?? Date.now()).toLocaleString());
                  setReceipt(null);
                }}
                onUnavailable={markUnavailable}
              />
            )}
            {central && target.platform === "windows" && (
              <SkillLibrarySync
                key={String(offline)}
                bridge={bridge}
                target={target}
                locked={locked || !data}
                onReadback={refresh}
                onUnavailable={markUnavailable}
              />
            )}
            {!offline && !central && !fallback && mappedProject && (
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() => setShowAgents(true)}
              >{gt`Discovered skills`}</Button>
            )}
            {!central && data?.project && (
              <div className="max-w-52">
                <Select value={agent} onValueChange={(value) => setAgent(value ?? "")}>
                  <SelectTrigger size="sm" aria-label={gt`Agent`}>
                    {data.agents.find((x) => x.key === agent)?.name ?? gt`All agents`}
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">{gt`All agents`}</SelectItem>
                    {data.agents.map((a) => (
                      <SelectItem key={a.key} value={a.key}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
            <Button
              size="sm"
              onClick={() => {
                setSearchLibrary("");
                setPicker(true);
              }}
              disabled={locked || !data?.capabilities.deploy}
            >
              <PlusIcon />
              {central ? gt`Deploy to project` : gt`Add skills`}
            </Button>
          </div>
        </div>
        {global.prompt}
        {global.notice && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {global.notice}
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-60 break-words">
                <p className="font-medium">{gt`Selected device · ${{ device: target.machine }}`}</p>
                <p>{error}</p>
                {data && (
                  <p className="mt-1 text-xs">
                    {offline
                      ? gt`Read only · Last read ${{ time: readAt }} · Agent visibility unverified`
                      : gt`Last read ${{ time: readAt }}. Refresh before making changes.`}
                  </p>
                )}
              </div>
              {(!offline || target.bindingId) && (
                <Button size="sm" disabled={refreshing} onClick={refresh}>
                  <RefreshCwIcon />
                  {offline ? gt`Refresh Infra` : gt`Retry`}
                </Button>
              )}
            </div>
          </div>
        )}
        {updatedCopy && !operation && !error && (
          <div role="status" className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <CircleCheckIcon className="size-4 text-success" />
            <span>{gt`Project copy updated.`}</span>
            <span className="break-all font-mono text-xs text-muted-foreground">{updatedCopy}</span>
          </div>
        )}
        {receipt && (
          <div role="status" className="mt-4 rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="flex flex-wrap items-center gap-1.5 font-medium">
              <CircleCheckIcon className="size-4 shrink-0 text-success" />
              {receipt.preview.action === "deploy"
                ? gt`Deployed to project`
                : receipt.preview.action === "enable"
                  ? gt`Enabled in project`
                  : receipt.preview.action === "undeploy"
                    ? gt`Project copy removed. The central skill was retained.`
                    : gt`Project copy disabled. Files retained.`}
            </p>
            <p className="mt-1 break-words">
              {receipt.preview.skill} · {receipt.preview.project.name} · {receipt.preview.agent}
            </p>
            <p className="break-all font-mono text-xs">
              {receipt.path ?? receipt.preview.project.path}
            </p>
            {(receipt.preview.action === "deploy" || receipt.preview.action === "enable") && (
              <>
                <p className="mt-1 text-xs text-muted-foreground">{gt`Project files verified. No skill was run.`}</p>
                {!offline &&
                  (candidates.length > 1 || (!mappedProject && candidates.length === 1)) && (
                    <div className="mt-2 max-w-sm">
                      <Select
                        value={mappedProject?.id ?? null}
                        onValueChange={(value) => {
                          if (value) setReceipt({ ...receipt, projectId: value });
                        }}
                      >
                        <SelectTrigger size="sm" aria-label={gt`Choose a T3 project`}>
                          {mappedProject?.title ?? gt`Choose a T3 project`}
                        </SelectTrigger>
                        <SelectPopup>
                          {candidates.map((project) => (
                            <SelectItem key={project.id} value={project.id}>
                              {project.title} · {project.id}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  )}
                {!offline && mappedProject && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        discovery.refresh();
                        setShowAgents(true);
                      }}
                    >{gt`Check agent discovery`}</Button>
                    {central && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          void navigate({
                            to: "/skills",
                            search: {
                              environmentId: mappedProject.environmentId,
                              projectId: mappedProject.id,
                            },
                          })
                        }
                      >{gt`Open project skills`}</Button>
                    )}
                  </div>
                )}
                {!offline && !candidates.length && (
                  <UnregisteredFolder
                    machine={target.machine}
                    folder={receipt.preview.project.path}
                    agentName={
                      data?.agents.find((item) => item.key === receipt.preview.agent)?.name ??
                      receipt.preview.agent
                    }
                  />
                )}
              </>
            )}
          </div>
        )}
        {fallback ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              {unregistered && (
                <p className="text-sm text-muted-foreground">{gt`This project is not registered in Infra. Only T3 discovery is available.`}</p>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={refreshing || (offline && !target.bindingId)}
                onClick={refresh}
              >{gt`Refresh skills`}</Button>
            </div>
            <DiscoveryList
              skills={discovery.data?.skills}
              pending={discovery.isPending}
              error={discovery.error}
            />
          </div>
        ) : !data ? (
          busy && (
            <p
              role="status"
              className="py-16 text-center text-sm text-muted-foreground"
            >{gt`Loading skill library…`}</p>
          )
        ) : (
          <>
            <div className="my-5 flex flex-wrap items-center gap-3">
              <div className="min-w-40 flex-1 sm:max-w-sm">
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={gt`Search skills…`}
                  aria-label={gt`Search skills`}
                />
              </div>
              <div className="flex-1" />
              {!central && (
                <div className="max-w-56">
                  <Select value={state} onValueChange={(value) => setState(value ?? "all")}>
                    <SelectTrigger size="sm" aria-label={gt`Project status`}>
                      {statuses[state]}
                    </SelectTrigger>
                    <SelectPopup>
                      {Object.entries(statuses).map(([key, label]) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              )}
              {central && (
                <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
                  {(["all", "enabled", "disabled"] as const).map((s, i) => (
                    <Button
                      key={s}
                      size="xs"
                      variant={state === s ? "secondary" : "ghost-muted"}
                      onClick={() => setState(s)}
                    >
                      {[gt`All`, gt`Globally deployed`, gt`No global deployment`][i]}
                    </Button>
                  ))}
                </div>
              )}
              <div className="flex gap-1 rounded-lg bg-muted p-1">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Refresh skills`}
                  onClick={refresh}
                  disabled={refreshing || (offline && !target.bindingId)}
                >
                  <RefreshCwIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant={list ? "ghost-muted" : "secondary"}
                  aria-label={gt`Card view`}
                  aria-pressed={!list}
                  onClick={() => setList(false)}
                >
                  <LayoutGridIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant={list ? "secondary" : "ghost-muted"}
                  aria-label={gt`List view`}
                  aria-pressed={list}
                  onClick={() => setList(true)}
                >
                  <ListIcon />
                </Button>
              </div>
            </div>
            {tags.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs text-muted-foreground">{gt`Tags`}</span>
                <Button
                  size="xs-pill"
                  variant={!tag ? "default" : "ghost-muted"}
                  onClick={() => setTag("")}
                >{gt`All`}</Button>
                {tags.map((t) => (
                  <Button
                    key={t}
                    size="xs-pill"
                    variant={tag === t ? "default" : "ghost-muted"}
                    onClick={() => setTag(tag === t ? "" : t)}
                  >
                    {t}
                  </Button>
                ))}
              </div>
            )}
            {!!data?.presets.length && (
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs text-muted-foreground">{gt`Presets`}</span>
                {data.presets.map((item) => (
                  <Button
                    key={item.id}
                    size="xs-pill"
                    variant={preset === item.id ? "secondary" : "outline"}
                    onClick={() => setPreset(preset === item.id ? "" : item.id)}
                  >
                    <BoxesIcon />
                    {item.name}
                    <span className="text-muted-foreground">{item.skillCount}</span>
                  </Button>
                ))}
              </div>
            )}
            <div
              className={cn(
                "grid gap-3 border-t pt-5",
                list ? "grid-cols-1" : "@[670px]:grid-cols-2 @[990px]:grid-cols-3",
              )}
            >
              <SharedTooltipProvider>
                {inventory.map((card) => (
                  <div
                    key={card.key}
                    hidden={!visible.has(card.key)}
                    className={visible.has(card.key) ? "contents" : "hidden"}
                  >
                    <SkillCard
                      agent={agent}
                      card={card}
                      snapshot={data}
                      central={central}
                      list={list}
                      locked={locked}
                      onDetail={openDetail}
                      onOperation={setOperation}
                      pending={global.pending?.skillId === card.id ? global.pending : null}
                      onGlobal={global.toggle}
                    />
                  </div>
                ))}
              </SharedTooltipProvider>
            </div>
            {!shown.length && (
              <div className="flex flex-col items-center gap-3 py-14 text-sm text-muted-foreground">
                <SearchIcon className="size-7" />
                <p>{gt`No matching skills`}</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setTag("");
                    setPreset("");
                    setState("all");
                    setAgent("");
                  }}
                >{gt`Clear filters`}</Button>
              </div>
            )}
            {!offline && !central && data && (
              <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {discovery.isPending
                    ? gt`Checking agent visibility…`
                    : discovery.error
                      ? gt`Agent visibility is unavailable.`
                      : discovery.data
                        ? gt`${{ count: discovery.data.skills.length }} skill names discovered by agents`
                        : gt`Agent visibility has not been checked.`}
                </span>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={discovery.refresh}
                  disabled={!mappedProject || discovery.isPending}
                >{gt`Refresh agent skills`}</Button>
                <span>{gt`Discovery does not verify which copy was called.`}</span>
              </div>
            )}
            {!central && data && !data.capabilities.toggle && (
              <p className="mt-5 text-xs text-muted-foreground">{gt`This Infra CLI does not support enabling or disabling project skills yet.`}</p>
            )}
          </>
        )}
      </div>
      <Dialog open={showAgents} onOpenChange={setShowAgents}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{gt`Discovered skills`}</DialogTitle>
            <DialogDescription>
              {discoveryRoot} ·{" "}
              {gt`New sessions in this project. Same-name skills are merged, so discovery cannot confirm the version called.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <DiscoveryList
              skills={discovery.data?.skills}
              pending={discovery.isPending}
              error={discovery.error}
            />
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={discovery.refresh}
              disabled={discovery.isPending}
            >{gt`Refresh agent skills`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={detail !== null}
        onOpenChange={(open) => {
          if (!open) setDetail(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{detail?.card.name}</DialogTitle>
            <DialogDescription>{detail?.card.description}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {!!detail?.card.deployments.length && (
              <h3 className="mb-2 text-sm font-semibold">{gt`Project files`}</h3>
            )}
            {detail?.card.deployments.map((d) => (
              <div key={d.path + d.agent} className="space-y-1">
                <p className="text-sm font-medium">
                  {data?.agents.find((a) => a.key === d.agent)?.name ?? d.agent}
                </p>
                <p className="break-all font-mono text-xs text-muted-foreground">{d.path}</p>
                <p className="text-xs text-muted-foreground">
                  {!d.matchedSkillId
                    ? gt`Project only`
                    : d.syncStatus === "in_sync"
                      ? gt`Files in sync`
                      : d.syncStatus === "center_newer"
                        ? gt`Central version is newer`
                        : d.syncStatus === "project_newer"
                          ? gt`Local changes`
                          : gt`Modified`}{" "}
                  · {d.enabled ? gt`Enabled` : gt`Disabled`}
                  {d.enabled && <> · {gt`Pending verification`}</>}
                </p>
              </div>
            ))}
            {detail?.card.id && (
              <>
                <h3 className="my-2 text-sm font-semibold">{gt`Central library`}</h3>
                {detail.card.globallyShared && (
                  <p className="mb-2 text-xs">{gt`Globally shared`}</p>
                )}
                {!!detail.card.globalAgents.length && (
                  <p className="mb-2 text-xs">
                    {gt`Globally deployed`} ·{" "}
                    {detail.card.globalAgents
                      .map((key) => data?.agents.find((a) => a.key === key)?.name ?? key)
                      .join(", ")}
                  </p>
                )}
                <p className="mb-2 break-all font-mono text-xs text-muted-foreground">
                  {data?.library.find((skill) => skill.id === detail.card.id)?.path}
                </p>
                {detail.failure ? (
                  <p role="alert" className="text-sm text-destructive">
                    {detail.failure}
                  </p>
                ) : (
                  detail.markdown === null && <p>{gt`Loading skill library…`}</p>
                )}
              </>
            )}
            {detail?.markdown && (
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">
                {detail.markdown}
              </pre>
            )}
            {detail?.card.deployments.some((d) => d.syncStatus !== "in_sync") && (
              <p className="text-sm text-warning">{gt`Keep project-only or modified copies intact. Review their contents before changing deployments.`}</p>
            )}
          </DialogPanel>
        </DialogContent>
      </Dialog>
      <Dialog
        open={picker}
        onOpenChange={(open) => {
          if (!open) setPicker(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{gt`Add from skill center`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-1">
              <Input
                type="search"
                placeholder={gt`Search skills…`}
                aria-label={gt`Search library`}
                value={searchLibrary}
                onChange={(e) => setSearchLibrary(e.target.value)}
              />
              {!available.length && <p>{gt`No matching skills`}</p>}
              {available.map((s) => (
                <Button
                  key={s.id}
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPicker(false);
                    setOperation({ card: libraryCards([s])[0]!, action: "deploy" });
                  }}
                >
                  <BlocksIcon />
                  {s.name}
                </Button>
              ))}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPicker(false)}>{gt`Close`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {operation &&
        data &&
        (operation.action === "delete" ? (
          central &&
          !locked &&
          data.capabilities.global &&
          targetKey(data.target) === key && (
            <SkillDeleteDialog
              key={key + operation.card.key}
              bridge={bridge}
              snapshot={data}
              card={operation.card}
              onCancel={() => setOperation(null)}
              onUnavailable={markUnavailable}
              onApplied={(snapshot) => {
                generation.current++;
                setData(snapshot);
                setReceipt(null);
                setReadAt(new Date().toLocaleString());
                setOperation(null);
                if (tag && !snapshot.library.some((row) => row.tags.includes(tag))) setTag("");
                if (
                  preset &&
                  !snapshot.presets.some((row) => row.id === preset && row.skillCount > 0)
                )
                  setPreset("");
              }}
            />
          )
        ) : operation.action === "compare" ? (
          !locked &&
          targetKey(data.target) === key && (
            <SkillCopyDialog
              key={key}
              bridge={bridge}
              snapshot={data}
              card={operation.card}
              onCancel={() => setOperation(null)}
              onUnavailable={markUnavailable}
              onApplied={(snapshot, path) => {
                generation.current++;
                setData(snapshot);
                setReadAt(new Date().toLocaleString());
                setUpdatedCopy(path);
                setReceipt(null);
                setOperation(null);
                discovery.refresh();
              }}
            />
          )
        ) : (
          <SkillOperation
            key={operation.card.key + operation.action}
            bridge={bridge}
            target={target}
            snapshot={data}
            card={operation.card}
            action={operation.action}
            preferredAgent={agent}
            onUnavailable={markUnavailable}
            onCancel={() => setOperation(null)}
            onApplied={(snapshot, preview) => {
              generation.current++;
              setBusy(false);
              setUpdatedCopy(null);
              const copy = snapshot.projectSkills.find(
                (d) => d.agent === preview.agent && d.matchedSkillId === operation.card.id,
              );
              setReceipt({ preview, path: copy?.path, projectId: snapshot.target.projectId });
              if (!central) setData(snapshot);
              if (!central) setReadAt(new Date().toLocaleString());
              setError(null);
              setOperation(null);
              if (!central) discovery.refresh();
            }}
          />
        ))}
    </div>
  );
}

function SkillCardContent({
  card,
  snapshot,
  central,
  list,
  locked,
  onDetail,
  onOperation,
  pending,
  onGlobal,
}: {
  readonly card: SkillCardData;
  readonly snapshot: SkillManagerSnapshot;
  readonly central: boolean;
  readonly list: boolean;
  readonly locked: boolean;
  readonly agent: string;
  readonly onDetail: (card: SkillCardData) => void;
  readonly onOperation: (operation: Operation) => void;
  readonly pending: ReturnType<typeof useSkillGlobal>["pending"];
  readonly onGlobal: ReturnType<typeof useSkillGlobal>["toggle"];
}) {
  const gt = useGT();
  const changed = card.deployments.some(
    (d) => d.syncStatus !== "in_sync" && d.syncStatus !== "project_only",
  );
  const writable = removableDeployments(card, snapshot.agents);
  const agentKeys = card.deployments.map((d) => d.agent);
  const local = card.id === null;
  const StatusIcon = changed
    ? TriangleAlertIcon
    : card.enabled
      ? CircleCheckIcon
      : CircleDashedIcon;
  const label = local
    ? gt`Project only`
    : changed
      ? card.deployments.every((d) => d.syncStatus === "center_newer")
        ? gt`Central version is newer`
        : card.deployments.every((d) => d.syncStatus === "project_newer")
          ? gt`Local changes`
          : gt`Modified`
      : card.enabled
        ? gt`Files in sync`
        : gt`Disabled`;
  return (
    <article
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs/3 [content-visibility:auto] [contain-intrinsic-block-size:auto_10rem]",
        list && "sm:flex-row sm:items-center sm:[contain-intrinsic-block-size:auto_7rem]",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {!central && (
            <span
              className={cn(
                "size-2 shrink-0 rounded-full",
                card.enabled ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
          )}
          <button
            type="button"
            onClick={() => onDetail(card)}
            className="min-w-0 flex-1 truncate text-left text-sm font-semibold hover:text-primary"
          >
            {card.name}
          </button>
          {!central &&
            snapshot.project &&
            card.id &&
            snapshot.library.some((skill) => skill.id === card.id) && (
              <SharedTooltipTrigger
                label={gt`Compare project copy`}
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={locked}
                    aria-label={gt`Compare project copy` + " · " + card.name}
                    onClick={() => onOperation({ card, action: "compare" })}
                  />
                }
              >
                <FileDiffIcon />
              </SharedTooltipTrigger>
            )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`View skill details` + " · " + card.name}
            onClick={() => onDetail(card)}
          >
            <FileTextIcon />
          </Button>
          {central && (
            <SharedTooltipTrigger
              label={gt`Delete skill`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  disabled={locked || !snapshot.capabilities.global || !card.id}
                  aria-label={gt`Delete skill` + " · " + card.name}
                  onClick={() => onOperation({ card, action: "delete" })}
                />
              }
            >
              <Trash2Icon />
            </SharedTooltipTrigger>
          )}
        </div>
        <p className="mt-2 line-clamp-2 min-h-10 text-xs leading-5 text-muted-foreground">
          {card.description}
        </p>
        <div className="mt-3 flex flex-wrap gap-1">
          {card.tags.map((tag) => (
            <Badge
              key={tag}
              variant={
                ["success", "info", "warning"][(tag.codePointAt(0) ?? 0) % 3] as
                  | "success"
                  | "info"
                  | "warning"
              }
              size="sm"
            >
              {tag}
            </Badge>
          ))}
        </div>
      </div>
      <div
        className={cn(
          "mt-auto flex flex-wrap items-center gap-2 border-t pt-3",
          list && "sm:mt-0 sm:border-0 sm:pt-0",
        )}
      >
        {central ? (
          <SkillGlobalIcons
            card={card}
            snapshot={snapshot}
            locked={locked}
            pending={pending}
            onToggle={onGlobal}
          />
        ) : (
          <>
            <span
              className={cn(
                "flex flex-1 items-center gap-1 whitespace-nowrap text-xs",
                changed
                  ? "text-warning-foreground"
                  : !central && !local && card.enabled
                    ? "text-success-foreground"
                    : "text-muted-foreground",
              )}
            >
              <StatusIcon className="size-3.5" />
              {label}
              {!central && !local && !changed && card.enabled && (
                <SharedTooltipTrigger
                  render={<span role="img" aria-label={gt`Pending verification`} />}
                  label={gt`Project files read back. Agent invocation is unverified.`}
                >
                  <ClockIcon className="size-3.5 text-warning-foreground" />
                </SharedTooltipTrigger>
              )}
            </span>
            <div className="flex min-w-0 items-center gap-1 overflow-hidden">
              {Array.from(new Set(agentKeys)).map((key) => {
                const name = snapshot.agents.find((a) => a.key === key)?.name ?? key;
                return (
                  <SharedTooltipTrigger
                    key={key}
                    label={name}
                    render={<span aria-label={name} role="img" className="shrink-0 text-xs" />}
                  >
                    <AgentMark name={name} agent={key} />
                  </SharedTooltipTrigger>
                );
              })}
            </div>
          </>
        )}
        {central ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onOperation({ card, action: "deploy" })}
            disabled={locked || !snapshot.capabilities.deploy}
          >{gt`Deploy`}</Button>
        ) : (
          <>
            <Switch
              size="sm"
              checked={card.enabled}
              mixed={card.deployments.some((d) => d.enabled !== card.enabled)}
              disabled={
                locked ||
                !snapshot.capabilities.toggle ||
                card.deployments.length !== 1 ||
                writable.length !== 1
              }
              onCheckedChange={() =>
                onOperation({ card, action: card.enabled ? "disable" : "enable" })
              }
              aria-label={gt`Skill enabled`}
            />
            <Button
              size="icon-xs"
              variant="ghost-muted"
              onClick={() => onOperation({ card, action: "undeploy" })}
              disabled={locked || !snapshot.capabilities.undeploy || !writable.length}
              aria-label={gt`Remove deployment`}
            >
              <Trash2Icon />
            </Button>
          </>
        )}
      </div>
    </article>
  );
}

// Within one snapshot, only the agent filter changes which deployments a card represents.
const SkillCard = memo(
  SkillCardContent,
  (a, b) =>
    a.snapshot === b.snapshot &&
    a.agent === b.agent &&
    a.list === b.list &&
    a.locked === b.locked &&
    a.central === b.central &&
    a.card.key === b.card.key &&
    a.onDetail === b.onDetail &&
    a.pending === b.pending &&
    a.onGlobal === b.onGlobal &&
    a.onOperation === b.onOperation,
);

function UnregisteredFolder({
  machine,
  folder,
  agentName,
}: {
  readonly machine: string;
  readonly folder: string;
  readonly agentName: string;
}) {
  const gt = useGT();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: (error) => showAnchoredCopyErrorToast(ref, error),
  });
  return (
    <div className="mt-2 space-y-1 text-xs text-muted-foreground">
      <p>{gt`This folder isn’t in T3 yet. T3 can’t check whether ${{ agent: agentName }} can see this skill.`}</p>
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {gt`Add project`} → {machine} → {gt`Local folder`}
        </span>
        <code className="break-all select-text">{folder}</code>
        <Button
          ref={ref}
          size="xs"
          variant="outline"
          onClick={() => copyToClipboard(folder, undefined)}
        >
          {isCopied ? gt`Copied` : gt`Copy path`}
        </Button>
      </div>
    </div>
  );
}

function DiscoveryList({
  skills,
  pending,
  error,
}: {
  readonly skills: readonly AgentToolsSkill[] | undefined;
  readonly pending: boolean;
  readonly error: string | null;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const filtered = skills?.filter((skill) =>
    skill.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="space-y-3">
      <Input
        type="search"
        aria-label={gt`Search discovered skills`}
        placeholder={gt`Search skills…`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {pending && <p role="status">{gt`Checking agent visibility…`}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!pending && !error && !filtered?.length && <p>{gt`No matching skills`}</p>}
      {filtered?.map((skill) => (
        <article key={skill.name} className="space-y-1 border-b pb-3 text-sm">
          <h3 className="font-medium">{skill.name}</h3>
          <p className="text-xs text-muted-foreground">{skill.description}</p>
          <p className="text-xs">
            {skill.providers.join(", ")} ·{" "}
            {skill.enabled ? gt`Visible to agent` : gt`Disabled in this context`}
          </p>
        </article>
      ))}
    </div>
  );
}
