import type {
  SkillManagerBridge,
  SkillManagerProjectSkill,
  SkillManagerResult,
  SkillManagerSnapshot,
} from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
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
import type { SkillCardData } from "./skillManager.logic";

type Preview = Extract<SkillManagerResult, { status: "copyPreview" }>;
type Props = {
  bridge: SkillManagerBridge;
  snapshot: SkillManagerSnapshot;
  card: SkillCardData;
  onCancel: () => void;
  onUnavailable: (message: string) => void;
  onApplied: (next: SkillManagerSnapshot, path: string) => void;
};

function verified(
  before: SkillManagerSnapshot,
  after: SkillManagerSnapshot,
  item: SkillManagerProjectSkill,
) {
  const { target } = before;
  const actual = after.target;
  const rows = after.projectSkills.filter(
    (row) => row.agent === item.agent && row.matchedSkillId === item.matchedSkillId,
  );
  const entry = rows[0];
  return (
    target.environmentId === actual.environmentId &&
    target.bindingId === actual.bindingId &&
    target.platform === actual.platform &&
    target.machine === actual.machine &&
    after.machine.toLowerCase() === target.machine.toLowerCase() &&
    target.projectId === actual.projectId &&
    target.projectPath === actual.projectPath &&
    after.project?.id === before.project?.id &&
    after.project?.path === before.project?.path &&
    rows.length === 1 &&
    entry?.path === item.path &&
    entry.enabled === item.enabled &&
    entry.syncStatus === "in_sync"
  );
}

export function SkillCopyDialog({
  bridge,
  snapshot,
  card,
  onCancel,
  onUnavailable,
  onApplied,
}: Props) {
  const gt = useGT();
  const agents = Array.from(new Set(card.deployments.map((row) => row.agent)));
  const [agent, setAgent] = useState(agents.length === 1 ? agents[0]! : "");
  const selected = card.deployments.filter((row) => row.agent === agent);
  const item = selected.length === 1 ? selected[0] : undefined;
  const tool = snapshot.agents.find((row) => row.key === agent);
  const skill = snapshot.library.find((row) => row.id === card.id);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const submitted = useRef(false);
  const active = useRef(false);
  const disconnected = useStableCallback(() =>
    onUnavailable(gt`The connection was interrupted. Refresh the project before trying again.`),
  );
  const invalid = gt`The destination did not match the preview.`;
  const unavailable = gt`This project copy cannot be compared safely.`;
  const expired = gt`Target changed. Preview again.`;
  const shared = !!tool && (tool.sharedBy.length !== 1 || tool.sharedBy[0] !== agent);
  const eligible = !!item && !!skill && !!tool && !shared;
  useBlocker({ shouldBlockFn: () => writing, enableBeforeUnload: () => writing });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each selected agent needs its own live desktop comparison and expiring ticket
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    let timer: number | undefined;
    if (eligible && item && skill) {
      void bridge({ kind: "copyPreview", target: snapshot.target, skillId: skill.id, agent })
        .catch(() => null)
        .then((result) => {
          if (cancelled || !active.current) return;
          if (!result || result.status === "error" || result.status === "uncertain") {
            disconnected();
            return;
          }
          if (result.status !== "copyPreview") {
            setProblem(result.status === "stale" ? expired : unavailable);
            return;
          }
          if (result.skill !== skill.name || result.agent !== agent || result.path !== item.path) {
            setProblem(invalid);
            return;
          }
          setPreview(result);
          if (!result.blocked) {
            const remaining = result.expiresAt - Date.now();
            if (
              !result.ticket ||
              !(remaining > 0) ||
              !(result.added.length + result.modified.length + result.removed.length)
            )
              setProblem(expired);
            else
              timer = window.setTimeout(
                () => {
                  if (!submitted.current) setProblem(expired);
                },
                Math.min(remaining, 2_147_483_647),
              );
          }
        });
    }
    return () => {
      cancelled = true;
      active.current = false;
      window.clearTimeout(timer);
    };
  }, [
    agent,
    bridge,
    disconnected,
    eligible,
    expired,
    invalid,
    item,
    skill,
    snapshot.target,
    unavailable,
  ]);
  async function update() {
    if (!item || !preview?.ticket || preview.blocked || problem || submitted.current) return;
    if (Date.now() >= preview.expiresAt) {
      setProblem(expired);
      return;
    }
    submitted.current = true;
    setWriting(true);
    const result = await bridge({ kind: "copyExecute", ticket: preview.ticket }).catch(() => null);
    if (!active.current) return;
    setWriting(false);
    if (result?.status === "applied" && verified(snapshot, result.snapshot, item)) {
      onApplied(result.snapshot, item.path);
    } else if (result?.status === "stale" || result?.status === "unsupported") {
      setPreview(null);
      setProblem(result.status === "stale" ? expired : unavailable);
      submitted.current = false;
    } else
      onUnavailable(
        gt`Could not verify the project copy. Refresh the project before trying again.`,
      );
  }
  const reasons = {
    current: gt`Files in sync`,
    link: gt`Linked copies cannot be updated here.`,
    unverified: gt`No verified deployment record for this copy.`,
    baseline: gt`The original file contents could not be verified.`,
    modified: gt`Local changes are protected.`,
  };
  const warning =
    problem ||
    (agent && !eligible
      ? shared
        ? gt`This skill directory is shared with other agents. Changes are unavailable here.`
        : unavailable
      : null);
  function close() {
    if (submitted.current) return;
    active.current = false;
    onCancel();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt`Compare project copy`}</DialogTitle>
          <DialogDescription>
            {card.name} · {snapshot.machine} · {snapshot.project?.name}
            {agents.length === 1 && " · " + (tool?.name ?? agent)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3 text-sm">
            {agents.length > 1 && (
              <Select
                value={agent}
                disabled={writing}
                onValueChange={(value) => {
                  if (!value || value === agent || submitted.current) return;
                  setAgent(value);
                  setProblem(null);
                  setPreview(null);
                }}
              >
                <SelectTrigger aria-label={gt`Target agent`}>
                  {tool?.name ?? gt`Select agent`}
                </SelectTrigger>
                <SelectPopup>
                  {agents.map((key) => (
                    <SelectItem key={key} value={key}>
                      {snapshot.agents.find((a) => a.key === key)?.name ?? key}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            )}
            {item && (
              <p className="break-all font-mono text-xs text-muted-foreground">{item.path}</p>
            )}
            {warning ? (
              <p role="alert" className="text-warning-foreground">
                {warning}
              </p>
            ) : agent && !preview ? (
              <p role="status">{gt`Checking…`}</p>
            ) : null}
            {preview && (
              <>
                {preview.blocked && <p role="status">{reasons[preview.blocked]}</p>}
                {(
                  [
                    ["added", gt`Added`],
                    ["modified", gt`Modified`],
                    ["removed", gt`Removed`],
                  ] as const
                ).map(
                  ([kind, title]) =>
                    preview[kind].length > 0 && (
                      <div key={kind}>
                        <h3 className="mb-1 font-medium">
                          {title} · {preview[kind].length}
                        </h3>
                        <ul className="space-y-1 font-mono text-xs text-muted-foreground">
                          {preview[kind].map((file) => (
                            <li className="break-all" key={file}>
                              {file}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ),
                )}
                {!preview.blocked && !warning && (
                  <p className="text-muted-foreground">{gt`Apply all listed changes to this copy using the central version.`}</p>
                )}
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={writing} onClick={close}>{gt`Close`}</Button>
          {preview?.ticket && !preview.blocked && !warning && (
            <Button disabled={writing} onClick={() => void update()}>
              {writing ? gt`Applying…` : gt`Update project copy`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
