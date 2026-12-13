import { useBlocker } from "@tanstack/react-router";
import type {
  SkillManagerBridge,
  SkillManagerResult,
  SkillManagerTarget,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CloudDownloadIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";

type SyncResult = Extract<SkillManagerResult, { status: "syncPreview" | "syncApplied" }>;

export function SkillLibrarySync({
  bridge,
  target,
  locked,
  onReadback,
  onUnavailable,
}: {
  readonly bridge: SkillManagerBridge;
  readonly target: SkillManagerTarget;
  readonly locked: boolean;
  readonly onReadback: () => void;
  readonly onUnavailable: (message: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useBlocker({ shouldBlockFn: () => pending, enableBeforeUnload: () => pending });
  const sync = result?.sync;
  const ticket =
    result?.status === "syncPreview" && (!result.sync.blocked || result.sync.blocked === "current")
      ? result.ticket
      : null;
  const restrictions = {
    source: gt`The two devices do not share a verified private library.`,
    changes: gt`Windows has local changes. Review them before syncing.`,
    ahead: gt`Windows has unpublished changes.`,
    diverged: gt`The libraries have diverged. Resolve the differences before syncing.`,
    conflict: gt`Resolve the library conflicts on Windows before syncing.`,
    upstream: gt`The private library is unavailable or not configured.`,
  };
  async function checkOrApply(confirmedTicket?: string) {
    if (locked || pending) return;
    setOpen(true);
    setPending(true);
    setError(null);
    if (!confirmedTicket) setResult(null);
    const response = await bridge(
      confirmedTicket
        ? { kind: "syncExecute", ticket: confirmedTicket }
        : { kind: "syncPreview", target },
    ).catch((): SkillManagerResult => ({
      status: confirmedTicket ? "uncertain" : "error",
      message: gt`The connection was interrupted. Refresh the library before trying again.`,
    }));
    setPending(false);
    if (response.status === "syncPreview" || response.status === "syncApplied") {
      setResult(response);
      if (response.status === "syncApplied") onReadback();
      return;
    }
    setResult(null);
    const message =
      "message" in response ? response.message : gt`The library sync result could not be verified.`;
    if (response.status === "unsupported" || response.status === "stale") setError(message);
    else {
      setOpen(false);
      onUnavailable(message);
    }
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void checkOrApply()}
        disabled={locked || pending}
      >
        <CloudDownloadIcon />
        {gt`Check sync`}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent showCloseButton={!pending}>
          <DialogHeader>
            <DialogTitle>
              {result?.status === "syncApplied"
                ? gt`Windows library readback`
                : gt`Windows library sync`}
            </DialogTitle>
            <DialogDescription>{target.machine}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {pending && <p role="status">{ticket ? gt`Applying…` : gt`Checking…`}</p>}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {sync && (
              <div className="space-y-3 text-sm">
                <p>
                  {sync.version === "same"
                    ? gt`Mac and Windows have the same local library version. The latest remote revision has not been checked.`
                    : sync.version === "different"
                      ? gt`Mac and Windows library versions differ.`
                      : gt`The library versions could not be compared.`}
                </p>
                {sync.behind > 0 && (
                  <p>{gt`Windows is ${{ count: sync.behind }} commits behind the last known upstream revision.`}</p>
                )}
                {sync.missing.length ? (
                  <>
                    <h3 className="font-semibold">
                      {gt`Pending sync · Missing on Windows`} · {sync.missing.length}
                    </h3>
                    <ul className="max-h-48 space-y-1 overflow-auto rounded-lg border p-3">
                      {sync.missing.map((skill) => (
                        <li
                          key={skill.id}
                          className="flex flex-wrap justify-between gap-1 break-all"
                        >
                          <span>{skill.name}</span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {skill.id}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>{gt`All Mac skill IDs are present on Windows. Individual versions are unverified.`}</p>
                )}
                {sync.blocked && sync.blocked !== "current" && (
                  <p className="text-muted-foreground">{restrictions[sync.blocked]}</p>
                )}
                {ticket && (
                  <p className="rounded-lg bg-muted p-3">{gt`Pull and merge the entire private library into the Windows central library and rebuild its index. Infra may create a local backup commit. This will not push changes or create new deployments. Projects linked to the central library will reflect changes to the original skills.`}</p>
                )}
              </div>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >{gt`Close`}</Button>
            {ticket && (
              <Button
                disabled={pending || locked}
                onClick={() => void checkOrApply(ticket)}
              >{gt`Confirm full library sync`}</Button>
            )}
            {error && (
              <Button
                disabled={pending || locked}
                onClick={() => void checkOrApply()}
              >{gt`Check sync`}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
