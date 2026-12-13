import type {
  SkillManagerBridge,
  SkillManagerResult,
  SkillManagerSnapshot,
} from "@t3tools/contracts";
import { SHARED_GLOBAL_SKILL_TARGET } from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { matchesCenter } from "./skillBatch.logic";
import type { SkillCardData } from "./skillManager.logic";

type Preview = Extract<SkillManagerResult, { status: "deletePreview" }>;

export function SkillDeleteDialog({
  bridge,
  snapshot,
  card,
  onCancel,
  onUnavailable,
  onApplied,
}: {
  bridge: SkillManagerBridge;
  snapshot: SkillManagerSnapshot;
  card: SkillCardData;
  onCancel: () => void;
  onUnavailable: (message: string) => void;
  onApplied: (snapshot: SkillManagerSnapshot) => void;
}) {
  const gt = useGT();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const submitted = useRef(false);
  const active = useRef(false);
  const target = snapshot.target;
  const expired = gt`Target changed. Preview again.`;
  const unavailable = gt`Could not verify the skill. Refresh the library before deleting.`;
  useBlocker({ shouldBlockFn: () => writing, enableBeforeUnload: () => writing });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the desktop issues a short-lived deletion ticket for this device and skill.
  useEffect(() => {
    if (!card.id || !matchesCenter(target, snapshot)) return;
    active.current = true;
    let cancelled = false;
    let timer: number | undefined;
    void bridge({ kind: "deletePreview", target, skillId: card.id })
      .catch(() => null)
      .then((result) => {
        if (cancelled) return;
        if (
          result?.status !== "deletePreview" ||
          result.skillId !== card.id ||
          result.skill !== card.name ||
          result.path !== card.path
        ) {
          setProblem(unavailable);
          return;
        }
        if (!result.agents.length) {
          const remaining = result.expiresAt - Date.now();
          if (!result.ticket || !(remaining > 0)) {
            setProblem(expired);
            return;
          }
          timer = window.setTimeout(
            () => {
              if (!submitted.current) setProblem(expired);
            },
            Math.min(remaining, 2_147_483_647),
          );
        }
        setPreview(result);
      });
    return () => {
      cancelled = true;
      active.current = false;
      window.clearTimeout(timer);
    };
  }, [bridge, card, target, snapshot, expired, unavailable]);

  async function confirm() {
    if (!preview?.ticket || preview.agents.length || submitted.current || problem) return;
    if (preview.expiresAt <= Date.now()) return setProblem(expired);
    submitted.current = true;
    setWriting(true);
    const result = await bridge({ kind: "deleteExecute", ticket: preview.ticket }).catch(
      () => null,
    );
    if (!active.current) return;
    if (
      result?.status === "applied" &&
      matchesCenter(target, result.snapshot) &&
      !result.snapshot.library.some((item) => item.id === card.id || item.path === card.path)
    ) {
      onApplied(result.snapshot);
      return;
    }
    onUnavailable(
      result?.status === "stale" || result?.status === "unsupported"
        ? unavailable
        : gt`Could not confirm deletion. Refresh the library before trying again.`,
    );
  }

  const agents = preview?.agents.map((key) =>
    key === SHARED_GLOBAL_SKILL_TARGET
      ? gt`Global sharing`
      : (snapshot.agents.find((agent) => agent.key === key)?.name ?? key),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitted.current) onCancel();
      }}
    >
      <DialogContent showCloseButton={!writing}>
        <DialogHeader>
          <DialogTitle>{gt`Delete skill`}</DialogTitle>
          <DialogDescription className="break-all">
            {card.name} · {target.machine}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="break-all rounded-md bg-muted px-3 py-2 font-mono text-xs">{card.path}</p>
          {agents?.length ? (
            <div className="space-y-2 text-sm">
              <p>{gt`Remove these global deployments first. If you can’t remove them here, check them in Infra.`}</p>
              <p className="break-words font-medium">{agents.join(" · ")}</p>
            </div>
          ) : (
            <div className="space-y-2 text-sm">
              <p>{gt`This permanently deletes the skill folder and removes the skill from presets. Sync may propagate the deletion to other devices.`}</p>
              <p className="text-muted-foreground">{gt`Project copies stay in place. Links to this skill will stop working.`}</p>
            </div>
          )}
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <DialogAction
            variant="outline"
            onClick={onCancel}
            disabled={writing}
          >{gt`Cancel`}</DialogAction>
          {!agents?.length && (
            <Button
              variant="destructive"
              disabled={!preview?.ticket || !!problem || writing}
              onClick={() => void confirm()}
            >
              {writing ? gt`Deleting…` : !preview && !problem ? gt`Checking…` : gt`Delete skill`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
