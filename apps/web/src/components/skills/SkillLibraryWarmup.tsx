import { useAtomValue } from "@effect/atom-react";
import type { SkillManagerBridge } from "@t3tools/contracts";
import { useEffect, useRef } from "react";
import { useEnvironments } from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useSkillRelay } from "./useSkillRelay";
import { warmSkillLibraries } from "./skillDevice.logic";

export function SkillLibraryWarmup({ bridge }: { readonly bridge: SkillManagerBridge }) {
  const { isReady, environments } = useEnvironments();
  const local = useAtomValue(localEnvironmentIdAtom);
  const relay = useSkillRelay();
  const started = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wait for authenticated devices and idle renderer time before starting desktop reads.
  useEffect(() => {
    if (!isReady) return;
    const idle = window.requestIdleCallback(
      () => warmSkillLibraries(bridge, environments, local, started.current, relay),
      { timeout: 5000 },
    );
    return () => window.cancelIdleCallback(idle);
  }, [bridge, isReady, environments, local, relay]);
  return null;
}
