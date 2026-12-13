import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { resolveComposerQuota } from "./ComposerQuota.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

type Quota = NonNullable<ReturnType<typeof resolveComposerQuota>>;

function QuotaRing({
  provider,
  quota,
  notice,
}: {
  readonly provider: string;
  readonly quota: Quota["periods"][number];
  readonly notice: string;
}) {
  const gt = useGT();
  const { period, buckets, left } = quota;
  const window = period === "session" ? gt`5 hours` : gt`Weekly allowance`;
  const label =
    left === null
      ? gt`${{ provider }} · ${{ window }} · ${{ notice }}`
      : gt`${{ provider }} · ${{ window }} · ${{ left }}% left`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            role={left === null ? "img" : "meter"}
            aria-label={label}
            aria-valuenow={left ?? undefined}
            className="inline-flex cursor-default items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        <span
          aria-hidden="true"
          className="size-3.5 shrink-0 rounded-full text-foreground/80 mask-radial-closest-side mask-radial-from-65% mask-radial-from-transparent mask-radial-to-75% mask-radial-to-black"
          style={{
            backgroundImage: `conic-gradient(currentColor ${left ?? 0}%, color-mix(in srgb, currentColor 24%, transparent) 0)`,
          }}
        />
        <span aria-hidden="true" className="tabular-nums">
          {period === "session" ? gt`5h` : gt`7d`} {left === null ? "-" : `${left}%`}
        </span>
      </TooltipTrigger>
      <TooltipPopup>
        <div className="flex flex-col gap-0.5">
          <span>{label}</span>
          {buckets.length > 1 &&
            buckets.map((bucket) => (
              <span key={bucket.id} className="text-muted-foreground">
                {gt`${{ label: bucket.label }}: ${{ left: bucket.left }}% left`}
              </span>
            ))}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

export function ComposerQuota({
  providers,
  activeInstanceId,
}: {
  readonly providers: readonly ServerProvider[];
  readonly activeInstanceId: ProviderInstanceId | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const codex = resolveComposerQuota(providers, activeInstanceId, "codex");
  const antigravity = resolveComposerQuota(providers, activeInstanceId, "antigravity");
  if (!codex && !antigravity) return null;

  return (
    <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 px-2 pt-2 text-xs text-muted-foreground">
      {[codex, antigravity].map((quota) => {
        if (!quota) return null;
        const { provider, periods } = quota;
        const name = provider.driver === "codex" ? "Codex" : "Antigravity";
        const account = provider.displayName?.trim() || name;
        const notice =
          (provider.usageLimits && limitsNotice(provider.usageLimits, messages)) ??
          gt`No limits reported.`;
        return (
          <div key={provider.instanceId} className="flex items-center gap-2">
            <ProviderInstanceIcon driverKind={provider.driver} displayName={name} size="compact" />
            {periods.map((period) => (
              <QuotaRing key={period.period} provider={account} quota={period} notice={notice} />
            ))}
          </div>
        );
      })}
    </div>
  );
}
