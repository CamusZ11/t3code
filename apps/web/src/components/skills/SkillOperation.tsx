import type {
  SkillManagerBridge,
  SkillManagerResult,
  SkillManagerSnapshot,
  SkillManagerTarget,
} from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { removableDeployments, type SkillCardData } from "./skillManager.logic";

type Preview = Extract<SkillManagerResult, { status: "preview" }>;
export function SkillOperation({
  bridge,
  target,
  snapshot,
  card,
  action,
  onApplied,
  onUnavailable,
  preferredAgent,
  onCancel,
}: {
  readonly bridge: SkillManagerBridge;
  readonly target: SkillManagerTarget;
  readonly snapshot: SkillManagerSnapshot;
  readonly card: SkillCardData;
  readonly action: Preview["action"];
  readonly onApplied: (snapshot: SkillManagerSnapshot, preview: Preview) => void;
  readonly onUnavailable: (message: string) => void;
  readonly preferredAgent: string;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [projectPath, setProjectPath] = useState(snapshot.project?.path ?? "");
  const candidates =
    action !== "deploy"
      ? snapshot.agents.filter((a) =>
          removableDeployments(card, snapshot.agents).some(
            (d) =>
              d.agent === a.key && (action === "undeploy" || d.enabled === (action === "disable")),
          ),
        )
      : snapshot.agents.filter(
          (a) =>
            a.installed &&
            a.enabled &&
            !snapshot.projectSkills.some((d) => d.agent === a.key && d.matchedSkillId === card.id),
        );
  const [agent, setAgent] = useState(
    candidates.find((a) => a.key === preferredAgent)?.key ??
      (candidates.length === 1 ? candidates[0]!.key : ""),
  );
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const pending = checking !== null || writing;
  const previewRequest = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the response handler if navigation removes a read-only preview.
  useEffect(() => () => previewRequest.current?.abort(), []);
  function close() {
    if (writing) return;
    previewRequest.current?.abort();
    onCancel();
  }
  function startPreview(agentKey: string) {
    const request = new AbortController();
    previewRequest.current = request;
    setChecking(agentKey);
    setError(null);
    return request.signal;
  }

  useBlocker({ shouldBlockFn: () => writing, enableBeforeUnload: () => writing });
  function handleFailure(result: SkillManagerResult) {
    if (!("message" in result)) return;
    if (result.status === "error" || result.status === "uncertain") onUnavailable(result.message);
    else setError(result.message);
  }
  const selected = snapshot.projects.find((p) => p.path === projectPath);
  const activeAgent = candidates.find((a) => a.key === agent);
  const shared = snapshot.project
    ? (activeAgent?.sharedBy.filter((key) => key !== agent) ?? [])
    : [];
  const ready = !!projectPath && !!agent && !!card.id && shared.length === 0;
  const resolvedTarget = { ...target, projectPath };
  async function prepare() {
    if (!ready || pending || !card.id) return;
    const signal = startPreview(agent);
    const result = await bridge({
      kind: "preview",
      target: resolvedTarget,
      action,
      skillId: card.id,
      agent,
    }).catch((): SkillManagerResult => ({
      status: "error",
      message: gt`The deployment preview failed.`,
    }));
    if (signal.aborted) return;
    setChecking(null);
    if (result.status === "preview") setPreview(result);
    else handleFailure(result);
  }
  async function execute() {
    if (!preview || pending) return;
    setWriting(true);
    setError(null);
    const result = await bridge({ kind: "execute", ticket: preview.ticket }).catch(
      (): SkillManagerResult => ({
        status: "uncertain",
        message: gt`The connection was interrupted. Refresh the project before trying again.`,
      }),
    );
    setWriting(false);
    if (result.status === "applied") {
      onApplied(result.snapshot, preview);
      return;
    }
    setPreview(null);
    handleFailure(result);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent showCloseButton={!writing}>
        <DialogHeader>
          <DialogTitle>
            {action === "enable"
              ? gt`Enable project skill`
              : action === "disable"
                ? gt`Disable project skill`
                : preview
                  ? action === "deploy"
                    ? gt`Deployment preview`
                    : gt`Remove project deployment?`
                  : action === "deploy"
                    ? gt`Deploy to project`
                    : gt`Remove deployment`}
          </DialogTitle>
          <DialogDescription>{card.name}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="text-sm text-muted-foreground">{snapshot.machine}</p>
          {!preview ? (
            <div className="space-y-4">
              <label className="grid gap-1.5 text-sm">
                <span>{gt`Project`}</span>
                <Select
                  value={projectPath}
                  onValueChange={(value) => {
                    setProjectPath(value ?? "");
                    setError(null);
                  }}
                  disabled={!!snapshot.project || pending}
                >
                  <SelectTrigger aria-label={gt`Target project`}>
                    {selected?.name ?? snapshot.project?.name ?? gt`Select project`}
                  </SelectTrigger>
                  <SelectPopup>
                    {snapshot.projects
                      .filter((p) => p.exists)
                      .map((p) => (
                        <SelectItem key={p.id} value={p.path}>
                          <span>{p.name}</span>
                          <span className="ml-2 text-xs text-muted-foreground">{p.path}</span>
                        </SelectItem>
                      ))}
                  </SelectPopup>
                </Select>
              </label>
              <p className="break-all font-mono text-xs text-muted-foreground">{projectPath}</p>
              <label className="grid gap-1.5 text-sm">
                <span>{gt`Agent`}</span>
                <Select
                  value={agent}
                  onValueChange={(value) => {
                    setAgent(value ?? "");
                    setError(null);
                  }}
                  disabled={pending}
                >
                  <SelectTrigger aria-label={gt`Target agent`}>
                    {activeAgent?.name ?? gt`Select agent`}
                  </SelectTrigger>
                  <SelectPopup>
                    {candidates.map((a) => (
                      <SelectItem key={a.key} value={a.key}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </label>
              {activeAgent && snapshot.project && (
                <p className="break-all font-mono text-xs text-muted-foreground">
                  {activeAgent.skillsDir}
                </p>
              )}
              {shared.length > 0 && (
                <p role="alert" className="text-sm text-warning">
                  {gt`This skill directory is shared with other agents. Changes are unavailable here.`}{" "}
                  {shared.join(", ")}
                </p>
              )}
              {!candidates.length && (
                <p className="text-sm text-muted-foreground">{gt`No eligible agent is available for this operation.`}</p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm">
                {preview.project.name}
                {" / "}
                {snapshot.agents.find((a) => a.key === preview.agent)?.name ?? preview.agent}
              </p>
              {preview.paths.map((path, index) => (
                <p key={path} className="break-all rounded-md bg-muted p-3 font-mono text-xs">
                  {index === 1 ? "→ " : ""}
                  {path}
                </p>
              ))}
              <p className="text-sm text-muted-foreground">
                {action === "undeploy"
                  ? gt`Only this agent's project copy will be removed. The central skill and other deployments are kept.`
                  : action === "deploy"
                    ? gt`This applies to the selected project and agent only. Agent visibility will still need to be checked.`
                    : gt`Only this agent’s project directory will move. All files are preserved.`}
              </p>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={writing}>{gt`Cancel`}</Button>
          {preview ? (
            <Button
              variant={action === "undeploy" ? "destructive" : "default"}
              onClick={() => void execute()}
              disabled={pending}
            >
              {pending
                ? gt`Applying…`
                : action === "deploy"
                  ? gt`Confirm deployment`
                  : action === "undeploy"
                    ? gt`Confirm removal`
                    : action === "enable"
                      ? gt`Confirm enabling`
                      : gt`Confirm disabling`}
            </Button>
          ) : (
            <Button onClick={() => void prepare()} disabled={!ready || pending}>
              {pending ? <span role="status">{gt`Checking…`}</span> : gt`Preview changes`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
