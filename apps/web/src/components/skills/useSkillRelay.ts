import { useAtomValue } from "@effect/atom-react";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import { useRelayEnvironmentDiscovery } from "~/state/environments";

export function useSkillRelay() {
  const accountId = useAtomValue(managedRelaySessionAtom)?.accountId;
  const { listed, environments } = useRelayEnvironmentDiscovery();
  return { accountId, listed, environments };
}
