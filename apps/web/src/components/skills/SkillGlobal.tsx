import type {
  SkillManagerBridge,
  SkillManagerResult,
  SkillManagerSnapshot,
  SkillManagerTarget,
} from "@t3tools/contracts";
import { SHARED_GLOBAL_SKILL_TARGET } from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronUpIcon, GlobeIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { OpenAI, ClaudeAI, CursorIcon, AntigravityIcon, KiroIcon, TraeIcon } from "../Icons";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import type { SkillCardData } from "./skillManager.logic";

type Preview = Extract<SkillManagerResult, { status: "globalPreview" }>;
type Pending = {
  skillId: string;
  agent: string;
  stage: "checking" | "writing" | "confirming";
  confirm?: { preview: Preview; request: AbortController };
};
function sameKeys(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((key) => b.includes(key)) && new Set(a).size === a.length;
}
function pathKey(path: string, windows: boolean) {
  return windows ? path.replaceAll("\\", "/").toLowerCase() : path;
}

export function useSkillGlobal({
  bridge,
  target,
  data,
  locked,
  onApplied,
  onUnavailable,
}: {
  bridge: SkillManagerBridge;
  target: SkillManagerTarget;
  data: SkillManagerSnapshot | null;
  locked: boolean;
  onApplied: (snapshot: SkillManagerSnapshot) => void;
  onUnavailable: (message: string) => void;
}) {
  const gt = useGT();
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const writing = pending?.stage === "writing";
  useBlocker({ shouldBlockFn: () => writing, enableBeforeUnload: () => writing });
  const identity = JSON.stringify(target);
  const [scope, setScope] = useState({ identity, data, locked });
  if (scope.identity !== identity || scope.data !== data || scope.locked !== locked) {
    setScope({ identity, data, locked });
    setPending(null);
    setNotice(null);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an unmounted or superseded preview must never continue to execute.
  useLayoutEffect(() => {
    if (!scope.data || scope.locked) return;
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [scope]);
  function reset() {
    active.current?.abort();
    active.current = null;
    setPending(null);
  }
  function fail(result: SkillManagerResult) {
    reset();
    if (result.status === "unsupported" || result.status === "stale") {
      setNotice(
        result.message ===
          "Only verified links to the central library can be withdrawn globally. The local copy has been preserved."
          ? gt`Only verified links to the central library can be withdrawn globally. The local copy has been preserved.`
          : result.message,
      );
    } else
      onUnavailable(
        "message" in result
          ? result.message
          : gt`The global deployment could not be verified. Refresh the library before trying again.`,
      );
  }
  async function execute(skillId: string, preview: Preview, request: AbortController) {
    if (active.current !== request || request.signal.aborted || locked || !data) return;
    if (preview.expiresAt <= Date.now()) return fail(preview);
    const execution = new AbortController();
    active.current = execution;
    setPending({ skillId, agent: preview.agent, stage: "writing" });
    const result = await bridge({ kind: "execute", ticket: preview.ticket }).catch(
      (): SkillManagerResult => ({
        status: "uncertain",
        message: gt`The connection was interrupted. Refresh the library before trying again.`,
      }),
    );
    if (execution.signal.aborted) return;
    if (result.status !== "applied") return fail(result);
    const after = result.snapshot;
    const actual = after.target;
    const skill = after.library.find((row) => row.id === skillId);
    if (
      !skill ||
      skill.name !== preview.skill ||
      actual.projectId !== undefined ||
      actual.projectPath !== undefined ||
      after.project !== null ||
      actual.bindingId !== target.bindingId ||
      actual.environmentId !== target.environmentId ||
      actual.machine !== target.machine ||
      actual.platform !== target.platform ||
      after.machine.toLowerCase() !== target.machine.toLowerCase() ||
      (preview.agent === SHARED_GLOBAL_SKILL_TARGET &&
        after.sharedSkillsDir !== data.sharedSkillsDir) ||
      (preview.agent === SHARED_GLOBAL_SKILL_TARGET
        ? !!skill.globallyShared
        : skill.deployedTo.includes(preview.agent)) !==
        (preview.action === "deploy")
    )
      return fail(result);
    reset();
    onApplied(after);
  }
  const toggle = useStableCallback(async (card: SkillCardData, key: string) => {
    const agent = data?.agents.find((item) => item.key === key);
    const shared = key === SHARED_GLOBAL_SKILL_TARGET;
    const directory = shared ? data?.sharedSkillsDir : agent?.skillsDir;
    const skill = data?.library.find((item) => item.id === card.id);
    if (
      active.current ||
      locked ||
      target.projectId !== undefined ||
      target.projectPath !== undefined ||
      !data?.capabilities.global ||
      !directory ||
      !skill ||
      (shared && skill.globalShareOccupied)
    )
      return;
    const activeDeployment = shared ? skill.globallyShared : skill.deployedTo.includes(key);
    const action = activeDeployment ? "undeploy" : "deploy";
    if (!shared && action === "deploy" && (!agent?.enabled || !agent.installed)) return;
    const request = new AbortController();
    active.current = request;
    setNotice(null);
    setPending({ skillId: skill.id, agent: key, stage: "checking" });
    const result = await bridge({
      kind: "globalPreview",
      target,
      skillId: skill.id,
      agent: key,
      action,
    }).catch((): SkillManagerResult => ({
      status: "error",
      message: gt`The deployment preview failed.`,
    }));
    if (request.signal.aborted) return;
    if (result.status !== "globalPreview") return fail(result);
    const windows = target.platform === "windows";
    const folder = pathKey(directory, windows).replace(/\/+$/, "");
    const destination = pathKey(result.paths[0] ?? "", windows);
    const name = destination.slice(destination.lastIndexOf("/") + 1);
    if (
      !result.ticket ||
      !Number.isFinite(result.expiresAt) ||
      result.expiresAt <= Date.now() ||
      result.skill !== skill.name ||
      result.agent !== key ||
      result.action !== action ||
      result.paths.length !== 1 ||
      (shared
        ? result.sharedBy.length !== 0
        : !result.sharedBy.includes(key) || !sameKeys(result.sharedBy, agent?.sharedBy ?? [])) ||
      !name ||
      name === "." ||
      name === ".." ||
      !(windows ? /^(?:[a-z]:\/|\/\/)/.test(folder) : folder.startsWith("/")) ||
      destination !== folder + "/" + name ||
      (action === "deploy" && name !== pathKey(skill.path, windows).split("/").at(-1))
    )
      return fail(result);
    if (result.sharedBy.length > 1) {
      setPending({
        skillId: skill.id,
        agent: key,
        stage: "confirming",
        confirm: { preview: result, request },
      });
      return;
    }
    await execute(skill.id, result, request);
  });
  const confirmation = pending?.confirm;
  const shared = confirmation?.preview;
  const prompt = shared && pending && (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) reset();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{gt`Global deployment`}</DialogTitle>
          <DialogDescription>
            {shared.skill} · {target.machine} · {shared.agent}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="break-all rounded-md bg-muted p-3 font-mono text-xs">{shared.paths[0]}</p>
          <p className="my-2 text-sm text-warning-foreground">{gt`This shared directory affects ${{ agents: shared.sharedBy.map((key) => data?.agents.find((a) => a.key === key)?.name ?? key).join(", ") }}.`}</p>
          <p className="text-sm text-muted-foreground">
            {shared.action === "deploy"
              ? gt`This deployment applies to all projects for this agent on this device.`
              : gt`Only the global deployment will be removed. The central skill and project copies are kept.`}
          </p>
          <p className="text-sm text-muted-foreground">{gt`Infra may also update this agent’s setting in the active preset.`}</p>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={reset}>{gt`Cancel`}</Button>
          <Button
            variant={shared.action === "deploy" ? "default" : "destructive"}
            onClick={() => {
              void execute(pending.skillId, shared, confirmation.request);
            }}
          >
            {shared.action === "deploy" ? gt`Confirm deployment` : gt`Confirm removal`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { pending, notice, prompt, toggle };
}

const icons = {
  codex: OpenAI,
  claude: ClaudeAI,
  claudecode: ClaudeAI,
  cursor: CursorIcon,
  antigravity: AntigravityIcon,
  kiro: KiroIcon,
  trae: TraeIcon,
};
export function AgentMark({ name, agent }: { name: string; agent: string }) {
  const Icon = icons[agent.toLowerCase().replace(/[-_ ]/g, "") as keyof typeof icons];
  const words = name.trim().split(/\s+/);
  return Icon ? (
    <Icon className="size-4" />
  ) : (
    <span className="font-mono text-3xs font-semibold">
      {(words.length > 1 ? words[0]![0]! + words[1]![0]! : name.slice(0, 2)).toUpperCase()}
    </span>
  );
}

export function SkillGlobalIcons({
  card,
  snapshot,
  locked,
  pending,
  onToggle,
}: {
  card: SkillCardData;
  snapshot: SkillManagerSnapshot;
  locked: boolean;
  pending: Pending | null;
  onToggle: (card: SkillCardData, key: string) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const keys = Array.from(
    new Set([
      ...snapshot.agents.filter((a) => a.enabled && a.installed).map((a) => a.key),
      ...card.globalAgents,
    ]),
  );
  const visible = expanded ? keys : keys.slice(0, 6);
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
      {(snapshot.sharedSkillsDir ? [SHARED_GLOBAL_SKILL_TARGET, ...visible] : visible).map(
        (key) => {
          const shared = key === SHARED_GLOBAL_SKILL_TARGET;
          const agent = snapshot.agents.find((item) => item.key === key);
          const name = agent?.name ?? key;
          const deployed = shared ? !!card.globallyShared : card.globalAgents.includes(key);
          const occupied = shared && card.globalShareOccupied;
          const busy = pending?.agent === key;
          const progress = busy
            ? pending.stage === "writing"
              ? gt`Applying…`
              : gt`Checking…`
            : null;
          const label = occupied
            ? gt`Shared path occupied`
            : shared
              ? deployed
                ? gt`Globally shared`
                : gt`Global sharing`
              : deployed
                ? gt`Remove global deployment from ${{ agent: name }}`
                : gt`Deploy globally to ${{ agent: name }}`;
          const hint = occupied
            ? gt`A skill with this name already exists in the shared directory.`
            : shared
              ? deployed
                ? gt`Stop sharing`
                : gt`Share with Codex and Antigravity on this device.`
              : deployed
                ? gt`Only the global link is removed. The central skill and project copies are kept.`
                : gt`All projects on this device. Infra may update the active preset.`;
          return (
            <SharedTooltipTrigger
              key={key}
              label={
                <>
                  {label} · {snapshot.machine}
                  <br />
                  {progress ?? hint}
                  {deployed && !progress && !shared && (
                    <>
                      <br />
                      {gt`Infra may also update this agent’s setting in the active preset.`}
                    </>
                  )}
                </>
              }
              render={<span className="inline-flex" />}
            >
              <button
                type="button"
                aria-label={label}
                aria-pressed={deployed}
                aria-busy={busy}
                className={cn(
                  "inline-flex size-6 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default",
                  deployed ? "text-foreground" : "opacity-45 hover:opacity-100",
                  occupied && "text-warning-foreground opacity-100",
                  busy && "bg-muted opacity-100",
                )}
                disabled={
                  locked || !snapshot.capabilities.global || occupied || (!shared && !agent)
                }
                onClick={() => onToggle(card, key)}
              >
                {shared ? (
                  <GlobeIcon aria-hidden className="size-4" />
                ) : (
                  <AgentMark name={name} agent={key} />
                )}
              </button>
              {progress && (
                <span className="self-center text-xs text-muted-foreground" role="status">
                  {progress}
                </span>
              )}
            </SharedTooltipTrigger>
          );
        },
      )}
      {keys.length > 6 && (
        <button
          type="button"
          className="inline-flex size-6 items-center justify-center rounded-md text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-expanded={expanded}
          aria-label={expanded ? gt`Show fewer agents` : gt`Show more agents`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronUpIcon className="size-4" /> : "+" + (keys.length - 6)}
        </button>
      )}
    </div>
  );
}
