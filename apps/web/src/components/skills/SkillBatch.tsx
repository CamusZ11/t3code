import type { SkillManagerBridge, SkillManagerSnapshot } from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListChecksIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import {
  interruptedRows,
  planBatch,
  runBatch,
  matchesCenter,
  type BatchAction,
  type BatchRow,
} from "./skillBatch.logic";

type Props = {
  bridge: SkillManagerBridge;
  snapshot: SkillManagerSnapshot;
  locked: boolean;
  onRead: (data: SkillManagerSnapshot, readAt?: number) => void;
  onUnavailable: (message: string) => void;
};

export function SkillBatch(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SharedTooltipTrigger
        label={gt`Batch deployment`}
        render={
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={gt`Batch deployment`}
            disabled={props.locked || !props.snapshot.capabilities.global}
            onClick={() => setOpen(true)}
          />
        }
      >
        <ListChecksIcon />
      </SharedTooltipTrigger>
      {open && <BatchDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}
function toggle(values: string[], id: string) {
  return values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
}
function BatchDialog({
  bridge,
  snapshot,
  locked,
  onRead,
  onUnavailable,
  close,
}: Props & { close: () => void }) {
  const gt = useGT();
  const [action, setAction] = useState<BatchAction>("deploy");
  const [skills, setSkills] = useState<string[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [presets, setPresets] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState<{ initial: SkillManagerSnapshot; rows: BatchRow[] } | null>(
    null,
  );
  const [phase, setPhase] = useState<
    "select" | "loading" | "review" | "running" | "results" | "halted"
  >("select");
  const active = useRef<AbortController | null>(null);
  const running = phase === "running";
  const busy = running || phase === "loading";
  const target = snapshot.target;
  const identity = JSON.stringify(target);
  const [scope, setScope] = useState({ locked, identity });
  if (locked !== scope.locked || identity !== scope.identity) {
    setScope({ locked, identity });
    if (locked || identity !== scope.identity) setPhase("halted");
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disconnecting or leaving the device must cancel the remaining batch.
  useLayoutEffect(() => {
    if (scope.locked) return;
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [scope]);
  useBlocker({ shouldBlockFn: () => running, enableBeforeUnload: () => running });
  const rows = phase === "halted" && plan ? interruptedRows(plan.rows) : (plan?.rows ?? []);
  const count = (state: BatchRow["state"]) => rows.filter((row) => row.state === state).length;
  const agentName = (key: string) => snapshot.agents.find((a) => a.key === key)?.name ?? key;
  const reasons = {
    shared: gt`Conflicting deployments in the same directory.`,
    changed: gt`Target changed. Preview again.`,
    path: gt`The destination did not match the preview.`,
    preset: gt`Preset membership changed. Select the preset again.`,
    unavailable: gt`Agent unavailable`,
  };
  const states = {
    ready: action === "deploy" ? gt`Add` : gt`Remove`,
    skip: gt`Skipped`,
    conflict: gt`Conflict`,
    checking: gt`Checking…`,
    writing: gt`Applying…`,
    verified: gt`Verified`,
    failed: gt`Failed`,
    unknown: gt`Unverified`,
    notRun: gt`Not run`,
  };
  const agentsAvailable = snapshot.agents.filter(
    (a) => (a.installed && a.enabled) || snapshot.library.some((s) => s.deployedTo.includes(a.key)),
  );
  const visible = snapshot.library.filter((s) =>
    s.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function cancel() {
    if (running) return;
    active.current?.abort();
    close();
  }
  async function advance(retry = false) {
    if (active.current || locked || !snapshot.capabilities.global || phase === "halted") return;
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    try {
      if (!plan) {
        setPhase("loading");
        const result = await bridge({ kind: "inspect", target, force: true });
        if (signal.aborted) return;
        if (result.status !== "snapshot" || !matchesCenter(target, result.snapshot))
          throw new Error("Unavailable");
        const initial = result.snapshot;
        const frozen = planBatch(snapshot, initial, { action, skills, agents, presets });
        onRead(initial, result.readAt);
        setPlan({ initial, rows: frozen });
        setPhase("review");
        return;
      }
      setPhase("running");
      const result = await runBatch({
        bridge,
        initial: plan.initial,
        rows: plan.rows,
        signal,
        retry,
        presets,
        onRead,
        onRows: (next) => setPlan({ ...plan, rows: next }),
      });
      if (!result || signal.aborted) return;
      setPlan({ ...plan, rows: result });
      setPhase("results");
    } catch {
      if (signal.aborted) return;
      setPhase("halted");
      onUnavailable(gt`Batch stopped. Refresh the library to verify the remaining changes.`);
    } finally {
      if (active.current === request) active.current = null;
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle>{gt`Batch deployment`}</DialogTitle>
          <DialogDescription>
            {target.machine} · {gt`Global deployment`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {!plan && phase !== "halted" && (
            <div className="space-y-4 text-sm">
              <div className="flex gap-2">
                {(["deploy", "undeploy"] as const).map((intent) => (
                  <Button
                    key={intent}
                    variant={action === intent ? "secondary" : "outline"}
                    aria-pressed={action === intent}
                    disabled={busy}
                    size="sm"
                    onClick={() => setAction(intent)}
                  >
                    {intent === "deploy" ? gt`Deploy` : gt`Remove`}
                  </Button>
                ))}
              </div>
              <fieldset className="flex flex-wrap gap-3">
                <legend className="mb-2 font-medium">{gt`Agent`}</legend>
                {agentsAvailable.map((a) => (
                  <label className="flex items-center gap-2" key={a.key}>
                    <Checkbox
                      checked={agents.includes(a.key)}
                      disabled={busy}
                      onCheckedChange={() => setAgents(toggle(agents, a.key))}
                    />
                    {a.name}
                  </label>
                ))}
                {!agentsAvailable.length && gt`No eligible agent is available for this operation.`}
              </fieldset>
              {!!snapshot.presets.length && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">{gt`Presets`}</span>
                  {snapshot.presets.map((p) => {
                    const ids = snapshot.library
                      .filter((s) => s.presetIds.includes(p.id))
                      .map((s) => s.id);
                    return (
                      <Button
                        key={p.id}
                        size="xs"
                        variant="outline"
                        disabled={busy || !ids.length}
                        onClick={() => {
                          setSkills([...new Set([...skills, ...ids])]);
                          setPresets([...new Set([...presets, p.id])]);
                        }}
                      >
                        {p.name}
                      </Button>
                    );
                  })}
                </div>
              )}
              <Input
                type="search"
                aria-label={gt`Search skills`}
                placeholder={gt`Search skills…`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="max-h-56 space-y-2 overflow-auto">
                {visible.map((skill) => (
                  <label className="flex items-center gap-2 break-all" key={skill.id}>
                    <Checkbox
                      checked={skills.includes(skill.id)}
                      disabled={busy}
                      onCheckedChange={() => setSkills(toggle(skills, skill.id))}
                    />
                    {skill.name}
                  </label>
                ))}
                {!visible.length && gt`No matching skills`}
              </div>
              <p className="text-xs text-muted-foreground">{gt`${{ skills: skills.length }} skills × ${{ agents: agents.length }} agents`}</p>
            </div>
          )}
          {plan && (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-3 font-medium">
                {(["ready", "skip", "conflict", "verified", "failed", "unknown", "notRun"] as const)
                  .filter((state) => count(state) > 0)
                  .map((state) => (
                    <span key={state}>
                      {states[state]} · {count(state)}
                    </span>
                  ))}
              </div>
              <ul className="max-h-72 divide-y overflow-auto">
                {rows.map((row) => (
                  <li className="space-y-1 py-2" key={JSON.stringify([row.skillId, row.agent])}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="break-all">
                        {row.name} · {agentName(row.agent)}
                      </span>
                      <span className="shrink-0">{states[row.state]}</span>
                    </div>
                    <p className="break-all font-mono text-xs text-muted-foreground">{row.path}</p>
                    {row.shared.length > 1 && (
                      <p className="text-xs text-warning-foreground">{gt`This shared directory affects ${{ agents: row.shared.map(agentName).join(", ") }}.`}</p>
                    )}
                    {row.reason && (
                      <p className="text-xs text-warning-foreground">{reasons[row.reason]}</p>
                    )}
                    {row.message && (
                      <p className="text-xs text-destructive">
                        {row.message ===
                        "Only verified links to the central library can be withdrawn globally. The local copy has been preserved."
                          ? gt`Only verified links to the central library can be withdrawn globally. The local copy has been preserved.`
                          : row.message}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {phase === "review" && (
                <p className="text-xs text-muted-foreground">
                  {action === "deploy"
                    ? gt`All projects on this device. Infra may update the active preset.`
                    : gt`Only verified global links will be removed. Project copies and central skills are kept. Infra may update the active preset.`}
                </p>
              )}
            </div>
          )}
          {phase === "halted" && (
            <p
              role="alert"
              className="text-sm text-destructive"
            >{gt`Batch stopped. Refresh the library to verify the remaining changes.`}</p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={running} onClick={cancel}>{gt`Close`}</Button>
          {phase === "review" && (
            <Button
              variant="outline"
              onClick={() => {
                setPlan(null);
                setPhase("select");
                if (rows.some((row) => row.reason === "preset")) {
                  setPresets([]);
                  setSkills([]);
                }
              }}
            >{gt`Back`}</Button>
          )}
          {phase === "select" || phase === "loading" ? (
            <Button
              disabled={busy || !skills.length || !agents.length}
              onClick={() => void advance()}
            >
              {busy ? gt`Checking…` : gt`Preview changes`}
            </Button>
          ) : phase === "review" ? (
            <Button
              disabled={!count("ready")}
              variant={action === "deploy" ? "default" : "destructive"}
              onClick={() => void advance()}
            >
              {action === "deploy" ? gt`Confirm deployment` : gt`Confirm removal`}
            </Button>
          ) : running ? (
            <span role="status" className="text-sm">{gt`Applying…`}</span>
          ) : (
            phase === "results" &&
            !count("notRun") &&
            count("failed") > 0 && (
              <Button onClick={() => void advance(true)}>{gt`Retry failed`}</Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
