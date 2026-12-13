import type {
  EnvironmentId,
  ScopedProjectRef,
  SkillManagerBridge,
  SkillManagerRequest,
  SkillManagerTarget,
} from "@t3tools/contracts";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";

interface Device {
  environmentId: string;
  entry: {
    enabled: boolean;
    target: { _tag: string; environmentId: string; connectionId?: string };
  };
  connection: { phase: string };
  serverConfig: {
    hostname?: string;
    environment: { environmentId: string; platform: { os: string } };
  } | null;
}

interface Relay {
  accountId: string | undefined;
  listed: boolean;
  environments: ReadonlyMap<string, { environment: { environmentId: string; linkedAt: string } }>;
}

interface Pairing {
  key: string;
  linkedAt: string | undefined;
}

function rememberedDevice(key: string) {
  try {
    const value = localStorage.getItem(key);
    if (!value) return null;
    const { machine, platform, linkedAt } = JSON.parse(value);
    if (
      typeof machine !== "string" ||
      !machine.trim() ||
      (platform !== "darwin" && platform !== "windows") ||
      (linkedAt !== undefined && (typeof linkedAt !== "string" || !linkedAt.trim()))
    )
      return null;
    return {
      machine: machine as string,
      platform: platform as SkillManagerTarget["platform"],
      linkedAt: linkedAt as string | undefined,
    };
  } catch {
    return null;
  }
}

export function deviceBinding(device: Device | undefined, relay?: Relay, allowHistory = true) {
  if (!device?.entry.enabled) return null;
  const { environmentId, entry, serverConfig: config } = device;
  if (!environmentId.trim() || entry.target.environmentId !== environmentId) return null;
  const { _tag, connectionId } = entry.target;
  const viaRelay = _tag === "RelayConnectionTarget";
  const owner = viaRelay ? relay?.accountId : connectionId;
  if (!owner?.trim() && _tag !== "PrimaryConnectionTarget") return null;
  const registration = viaRelay ? relay?.environments.get(environmentId)?.environment : undefined;
  if (
    viaRelay &&
    ((relay?.listed && !registration) ||
      (registration && registration.environmentId !== environmentId))
  )
    return null;
  const key = "t3code:skill-device:v1:" + JSON.stringify([environmentId, _tag, owner]);
  const offline = device.connection.phase !== "connected" || !config;
  if (offline && !allowHistory) return null;
  const prior = offline || (viaRelay && !registration) ? rememberedDevice(key) : null;
  const linkedAt = registration?.linkedAt ?? prior?.linkedAt;
  if (viaRelay && !linkedAt?.trim()) return null;
  if (offline && (!prior || prior.linkedAt !== linkedAt)) return null;
  const machine = config ? config.hostname : prior?.machine;
  const platform = config ? config.environment.platform.os : prior?.platform;
  if (
    (config && config.environment.environmentId !== environmentId) ||
    !machine?.trim() ||
    (platform !== "darwin" && platform !== "windows")
  )
    return null;
  if (prior && (prior.machine !== machine || prior.platform !== platform)) return null;
  const bindingId = JSON.stringify([_tag, owner, linkedAt]);
  return {
    key,
    linkedAt,
    target: { environmentId, bindingId, platform, machine } satisfies SkillManagerTarget,
    offline,
  };
}

export function projectTarget(
  target: SkillManagerTarget,
  ref: ScopedProjectRef | undefined,
  project: { environmentId: string; id: string; workspaceRoot: string } | null,
): SkillManagerTarget | null {
  if (!ref) return target;
  if (
    !project ||
    project.environmentId !== target.environmentId ||
    ref.environmentId !== target.environmentId ||
    project.id !== ref.projectId ||
    !project.id.trim()
  )
    return null;
  const projectPath = project.workspaceRoot;
  if (
    target.platform === "windows"
      ? projectPath.length < 3 || !isWindowsAbsolutePath(projectPath)
      : !projectPath.startsWith("/")
  )
    return null;
  return { ...target, projectId: project.id, projectPath };
}

export async function runSkillRequest(
  bridge: SkillManagerBridge,
  pairing: Pairing,
  request: SkillManagerRequest,
) {
  const { key, linkedAt } = pairing;
  const result = await bridge(request);
  if (request.kind === "inspect" && "code" in result && result.code === "identity_mismatch") {
    const previous = rememberedDevice(key);
    if (
      previous?.machine === request.target.machine &&
      previous.linkedAt === linkedAt &&
      previous.platform === request.target.platform
    ) {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
  }
  if (request.kind === "inspect" && result.status === "snapshot") {
    const { machine, platform, environmentId } = request.target;
    const actual = result.snapshot.target;
    if (
      actual.environmentId === environmentId &&
      actual.bindingId === request.target.bindingId &&
      actual.machine === machine &&
      actual.platform === platform &&
      result.snapshot.machine.toLowerCase() === machine.toLowerCase()
    ) {
      try {
        localStorage.setItem(key, JSON.stringify({ machine, platform, linkedAt }));
      } catch {
        // An unavailable renderer store only disables offline lookup after a restart.
      }
    }
  }
  return result;
}

export function warmSkillLibraries(
  bridge: SkillManagerBridge,
  devices: readonly Device[],
  local: EnvironmentId | null,
  started: Set<string>,
  relay?: Relay,
) {
  for (const device of devices) {
    const binding = deviceBinding(device, relay, false);
    if (!binding) continue;
    const { target } = binding;
    if (
      target.platform === "darwin"
        ? target.environmentId !== local
        : target.machine.toUpperCase() !== "CAMUSZHANG"
    )
      continue;
    const identity = JSON.stringify(target);
    if (started.has(identity)) continue;
    started.add(identity);
    void runSkillRequest(bridge, binding, { kind: "inspect", target }).catch(() => {});
  }
}
