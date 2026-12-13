import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";

const isAntigravityGeminiBucket = (bucket: { readonly id: string; readonly label: string }) =>
  bucket.id.startsWith("gemini-") || /\bgemini\b/i.test(bucket.label);

export function resolveComposerQuota(
  providers: readonly ServerProvider[],
  activeInstanceId: ProviderInstanceId | undefined,
  driver: "codex" | "antigravity",
) {
  const candidates = providers.filter(
    (provider) => provider.driver === driver && provider.enabled && provider.installed,
  );
  const provider =
    candidates.find((candidate) => candidate.instanceId === activeInstanceId) ??
    candidates.find((candidate) => String(candidate.instanceId) === driver) ??
    candidates[0];
  if (!provider) return null;

  const limits = provider.usageLimits;
  const windows =
    provider.auth.status === "unauthenticated" || limits?.unavailable || limits?.needsUsageAccess
      ? []
      : (limits?.windows ?? []);

  return {
    provider,
    periods: (driver === "codex" ? (["weekly"] as const) : (["session", "weekly"] as const)).map(
      (period) => {
        const rawBuckets = windows
          .filter(
            (window) =>
              window.kind === period &&
              (period === "weekly" || window.windowDurationMins === 5 * 60),
          )
          .map((window) => ({
            id: window.id,
            label: window.label,
            left: remainingPercent(window),
          }));
        const geminiBuckets =
          driver === "antigravity" ? rawBuckets.filter(isAntigravityGeminiBucket) : [];
        const buckets =
          geminiBuckets.length > 0
            ? [
                ...geminiBuckets,
                ...rawBuckets.filter((bucket) => !isAntigravityGeminiBucket(bucket)),
              ]
            : rawBuckets;
        const primaryBuckets = geminiBuckets.length > 0 ? geminiBuckets : buckets;
        return {
          period,
          buckets,
          left:
            primaryBuckets.length === 0
              ? null
              : Math.min(...primaryBuckets.map((bucket) => bucket.left)),
        };
      },
    ),
  };
}
