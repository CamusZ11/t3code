import { expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId, type SkillManagerTarget } from "@t3tools/contracts";
import {
  deviceBinding,
  projectTarget,
  warmSkillLibraries,
  runSkillRequest,
} from "./skillDevice.logic";

const id = EnvironmentId.make("windows");
const pc = {
  environmentId: id,
  entry: {
    enabled: true,
    target: { _tag: "BearerConnectionTarget", environmentId: id, connectionId: "paired" },
  },
  connection: { phase: "connected" },
  serverConfig: {
    hostname: "CAMUSZHANG",
    environment: { environmentId: id, platform: { os: "windows" } },
  },
} as const;

const snapshotFor = (target: SkillManagerTarget) => async () => ({
  status: "snapshot" as const,
  snapshot: {
    target,
    machine: target.machine,
    agents: [],
    library: [],
    projects: [],
    project: null,
    projectSkills: [],
    presets: [],
    capabilities: { deploy: false, undeploy: false, toggle: false },
  },
});

it("warms only the known Windows machine and local Mac once per startup", () => {
  const local = EnvironmentId.make("mac");
  const mac = {
    ...pc,
    environmentId: local,
    entry: {
      enabled: true,
      target: { _tag: "PrimaryConnectionTarget" as const, environmentId: local },
    },
    serverConfig: {
      hostname: "Mac",
      environment: { environmentId: local, platform: { os: "darwin" } },
    },
  };
  const bridge = vi.fn(async () => ({ status: "error" as const, message: "offline" }));
  const started = new Set<string>();
  warmSkillLibraries(
    bridge,
    [
      mac,
      { ...pc, serverConfig: null },
      { ...pc, connection: { phase: "offline" } },
      { ...pc, serverConfig: { ...pc.serverConfig, hostname: "OTHER" } },
      { ...pc, entry: { ...pc.entry, enabled: false } },
      { ...pc, environmentId: local },
    ],
    null,
    started,
  );
  expect(bridge).not.toHaveBeenCalled();
  warmSkillLibraries(bridge, [mac, pc], local, started);
  warmSkillLibraries(bridge, [mac, { ...pc }], local, started);
  expect(bridge.mock.calls).toEqual([
    [
      {
        kind: "inspect",
        target: {
          environmentId: local,
          platform: "darwin",
          machine: "Mac",
          bindingId: expect.any(String),
        },
      },
    ],
    [
      {
        kind: "inspect",
        target: {
          environmentId: id,
          platform: "windows",
          machine: "CAMUSZHANG",
          bindingId: expect.any(String),
        },
      },
    ],
  ]);
});

it("recovers a verified binding for cache reads only while the same pairing remains", async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  try {
    const online = deviceBinding(pc);
    if (!online) throw new Error("Missing device");
    const disconnected = {
      ...pc,
      connection: { phase: "connecting" as const },
      serverConfig: null,
    };
    expect(deviceBinding(disconnected)).toBeNull();
    const { target } = online;
    const request = { kind: "inspect" as const, target };
    await runSkillRequest(async () => ({ status: "error", message: "offline" }), online, request);
    expect(deviceBinding(disconnected)).toBeNull();
    await runSkillRequest(snapshotFor(target), online, request);
    expect(deviceBinding(disconnected)).toEqual({ ...online, offline: true });
    expect(
      deviceBinding({
        ...disconnected,
        entry: { ...pc.entry, target: { ...pc.entry.target, connectionId: "new" } },
      }),
    ).toBeNull();
    expect(
      deviceBinding({ ...disconnected, serverConfig: { ...pc.serverConfig, hostname: "another" } }),
    ).toBeNull();
    expect(deviceBinding(undefined)).toBeNull();
    await runSkillRequest(
      async () => ({ status: "error", message: "changed", code: "identity_mismatch" }),
      online,
      request,
    );
    expect(deviceBinding(disconnected)).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps a relay library bound to its account and registration while the host is offline", async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  try {
    const relayPc = {
      ...pc,
      entry: { enabled: true, target: { _tag: "RelayConnectionTarget", environmentId: id } },
    };
    const relay = {
      accountId: "account",
      listed: true,
      environments: new Map([[id, { environment: { environmentId: id, linkedAt: "first" } }]]),
    };
    const offline = { ...relayPc, connection: { phase: "offline" }, serverConfig: null };
    const bridge = vi.fn(async () => ({ status: "error" as const, message: "offline" }));
    const started = new Set<string>();
    warmSkillLibraries(bridge, [relayPc], null, started);
    expect(bridge).not.toHaveBeenCalled();
    warmSkillLibraries(bridge, [relayPc], null, started, relay);
    expect(bridge).toHaveBeenCalledOnce();
    const unknown = { ...relay, listed: false, environments: new Map() };
    expect(deviceBinding(relayPc, unknown)).toBeNull();
    const online = deviceBinding(relayPc, relay)!;
    expect(online.target.bindingId).toBeTruthy();
    expect(deviceBinding(relayPc, { ...relay, accountId: "other" })?.target.bindingId).not.toBe(
      online.target.bindingId,
    );
    const relinked = {
      ...relay,
      environments: new Map([[id, { environment: { environmentId: id, linkedAt: "second" } }]]),
    };
    expect(deviceBinding(relayPc, relinked)?.target.bindingId).not.toBe(online.target.bindingId);
    const { target } = online;
    await runSkillRequest(snapshotFor(target), online, { kind: "inspect", target });
    expect(deviceBinding(relayPc, unknown)).toEqual(online);
    expect(deviceBinding(offline, relay)).toEqual({ ...online, offline: true });
    expect(
      deviceBinding(offline, { ...relay, listed: false, environments: new Map() })?.target,
    ).toEqual(target);
    expect(deviceBinding(offline, { ...relay, accountId: "different" })).toBeNull();
    expect(deviceBinding(offline, { ...relay, environments: new Map() })).toBeNull();
    expect(
      deviceBinding(offline, {
        ...relay,
        environments: new Map([[id, { environment: { environmentId: id, linkedAt: "new" } }]]),
      }),
    ).toBeNull();
    expect(deviceBinding(offline)).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("does not silently substitute a central library or a different project", () => {
  const ref = { environmentId: id, projectId: ProjectId.make("report") };
  const project = { environmentId: id, id: ref.projectId, workspaceRoot: "D:/项目" };
  const device = deviceBinding(pc)!;
  expect(projectTarget(device.target, ref, null)).toBeNull();
  expect(projectTarget(device.target, ref, { ...project, workspaceRoot: "D:" })).toBeNull();
  expect(projectTarget(device.target, ref, { ...project, workspaceRoot: "relative" })).toBeNull();
  expect(
    projectTarget(device.target, ref, { ...project, environmentId: EnvironmentId.make("other") }),
  ).toBeNull();
  expect(projectTarget(device.target, ref, project)).toEqual({
    ...device.target,
    projectId: "report",
    projectPath: "D:/项目",
  });
});
