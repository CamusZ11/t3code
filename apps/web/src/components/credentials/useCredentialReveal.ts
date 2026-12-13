import type { InfraCredentialsBridge, InfraResult, InfraTarget } from "@t3tools/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";

export type Failure = Extract<InfraResult<never>, { ok: false }>["error"];

export function unavailable() {
  return { ok: false, error: "unavailable" } as const;
}

// Keep revealed text out of React props, state, and memoized renders.
export function useCredentialReveal(
  bridge: InfraCredentialsBridge,
  fail: (error: Failure) => void,
) {
  const current = useRef<{ node: HTMLElement; timer: number } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const hide = useStableCallback(() => {
    if (!current.current) return;
    current.current.node.textContent = "";
    window.clearTimeout(current.current.timer);
    current.current = null;
    setActive(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear revealed text before navigation or backgrounding
  useLayoutEffect(() => {
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", hide);
      hide();
    };
  }, [hide]);
  async function reveal(target: InfraTarget, field: string, node: HTMLElement) {
    hide();
    const expires = Date.now() + 30_000;
    const request = { node, timer: window.setTimeout(hide, 30_000) };
    current.current = request;
    const result = await bridge.reveal({ ...target, field }).catch(unavailable);
    if (current.current !== request) return;
    if (
      !result.ok ||
      !node.isConnected ||
      !document.hasFocus() ||
      document.hidden ||
      Date.now() >= expires
    ) {
      hide();
      if (!result.ok) fail(result.error);
      return;
    }
    window.clearTimeout(request.timer);
    current.current = { node, timer: window.setTimeout(hide, 15_000) };
    node.textContent = result.value;
    setActive(target.id + ":" + field);
  }
  return { active, hide, reveal };
}
