import type {
  SkillManagerBridge,
  SkillManagerSnapshot,
  SkillManagerTarget,
  SkillManagerProjectSkill,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SkillWorkspace } from "./SkillWorkspace";
import "../../index.css";

vi.mock("~/state/entities", () => ({
  useProjects: () => [
    {
      environmentId: "windows",
      id: "t3-project",
      title: "Reports",
      workspaceRoot: '"d:\\work\\reports\\"',
    },
    { environmentId: "windows", id: "first", title: "Finance", workspaceRoot: "F:/财务AI武器库" },
    { environmentId: "windows", id: "second", title: "Finance", workspaceRoot: "f:/财务ai武器库/" },
    { environmentId: "other", id: "third", title: "Finance", workspaceRoot: "G:/Finance" },
  ],
}));
vi.mock("~/state/server", () => ({
  serverEnvironment: {
    toolsList: ({ input }: { input: { projectId: string } }) => input.projectId,
  },
}));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    isPending: false,
    error: null,
    refresh: () => {},
    data: atom
      ? {
          skills: [
            {
              name: atom === "second" ? "second-project-skill" : "t3-discovery",
              enabled: true,
              providers: ["codex"],
            },
          ],
        }
      : null,
  }),
}));

const center: SkillManagerTarget = {
  environmentId: "windows",
  platform: "windows",
  machine: "Office PC",
};
const project = { name: "Reports", path: "D:/Work/Reports", id: "infra-project", exists: true };
const target = { ...center, projectPath: project.path, projectId: "t3-project" };
const library = [
  "statement-check",
  "freight-match",
  "lark-sheets",
  "power-query",
  "warehouse-audit",
  "report-export",
].map((name, i) => ({
  id: name,
  name,
  description: [
    "Check monthly statements against shipment and storage charges.",
    "Compare shipping rates by tracking number and flag missing entries.",
    "Read a sheet and update selected rows.",
    "Check query steps and data types.",
    "Compare inventory with warehouse records.",
    "Prepare an Excel workbook and summary.",
  ][i]!,
  path: "D:/Library/" + name,
  enabled: true,
  tags: [["Finance", "Logistics", "Documents", "Data"][i % 4]!],
  presetIds: i < 2 ? ["monthly"] : [],
  deployedTo: i === 0 ? ["codex"] : [],
}));
const files: SkillManagerProjectSkill[] = library.map((skill, i) => ({
  name: skill.name,
  description: skill.description,
  path: project.path + "/.codex/skills/" + skill.name,
  relativePath: skill.name,
  agent: "codex",
  enabled: i !== 3,
  syncStatus: i === 2 ? "diverged" : i === 4 ? "project_only" : "in_sync",
  matchedSkillId: i === 4 ? null : skill.id,
}));
function snapshot(
  selected: SkillManagerTarget,
  entries: readonly SkillManagerProjectSkill[] = [],
): SkillManagerSnapshot {
  return {
    target: selected,
    machine: selected.machine,
    library,
    agents: [
      {
        key: "codex",
        name: "Codex",
        installed: true,
        enabled: true,
        skillsDir: project.path + "/.codex/skills",
        sharedBy: ["codex"],
      },
    ],
    projects: [project],
    presets: [{ id: "monthly", name: "Monthly close", skillCount: 2 }],
    project: selected.projectPath ? project : null,
    projectSkills: entries,
    capabilities: { deploy: true, toggle: true, undeploy: true },
  };
}
const button = (name: string) => page.getByRole("button", { name, exact: true });
it("filters global deployments and previews a selected Infra project before reading back its files", async () => {
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot(center) };
    if (
      request.kind === "preview" &&
      request.target.projectPath === project.path &&
      request.agent === "codex"
    )
      return {
        status: "preview",
        project,
        skill: files[0]!.name,
        action: request.action,
        agent: request.agent,
        paths: [files[0]!.path],
        ticket: "deploy",
        expiresAt: 123,
      };
    if (request.kind === "execute" && request.ticket === "deploy")
      return { status: "applied", snapshot: snapshot(target, [files[0]!]) };
    throw new Error("Unexpected operation");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={center} title="Skill center" />,
  );
  await expect.element(screen.getByText("statement-check")).toBeVisible();

  await screen.getByRole("button", { name: /Monthly close/ }).click();
  await expect.element(screen.getByText("power-query")).not.toBeVisible();
  await button("List view").click();
  await expect.element(button("List view")).toHaveAttribute("aria-pressed", "true");
  await button("Globally deployed").click();
  await expect.element(screen.getByText("freight-match")).not.toBeVisible();
  await button("Deploy").click();
  await page.getByRole("combobox", { name: "Target project" }).click();
  await page.getByRole("option", { name: /Reports/ }).click();
  await button("Preview changes").click();
  await expect.element(page.getByText(files[0]!.path)).toBeVisible();

  await button("Confirm deployment").click();
  await expect.element(screen.getByRole("status").getByText(files[0]!.path)).toBeVisible();
  await expect.element(screen.getByRole("status").getByText("Deployed to project")).toBeVisible();
  await expect.element(screen.getByText(/No skill was run/)).toBeVisible();
  await expect.element(screen.getByText("Globally deployed", { exact: true }).last()).toBeVisible();
  await expect.element(button("Open project skills")).toBeVisible();
  await button("Check agent discovery").click();
  await expect.element(page.getByRole("dialog").getByText("t3-discovery")).toBeVisible();
});
it("keeps deployment successful when discovery needs a project choice or a new T3 project", async () => {
  for (const path of ["F:\\财务AI武器库", "G:/Finance"]) {
    const destination = { ...project, name: "Finance", path };
    const copy = { ...files[0]!, path: path + "/.codex/skills/statement-check" };
    const bridge: SkillManagerBridge = async (request) => {
      if (request.kind === "cached") return { status: "miss" };
      if (request.kind === "inspect")
        return {
          status: "snapshot",
          snapshot: { ...snapshot(center), library: [library[0]!], projects: [destination] },
        };
      if (request.kind === "preview")
        return {
          status: "preview",
          project: destination,
          skill: copy.name,
          action: request.action,
          agent: request.agent,
          paths: [copy.path],
          ticket: "deploy",
          expiresAt: 123,
        };
      if (request.kind === "execute")
        return {
          status: "applied",
          snapshot: {
            ...snapshot({ ...center, projectPath: path }, [copy]),
            project: destination,
            projects: [destination],
          },
        };
      throw new Error("Unexpected operation");
    };
    await using screen = await render(
      <SkillWorkspace bridge={bridge} target={center} title="Skill center" />,
    );
    await button("Deploy").click();
    await page.getByRole("combobox", { name: "Target project" }).click();
    await page.getByRole("option", { name: /Finance/ }).click();
    await button("Preview changes").click();
    await button("Confirm deployment").click();
    await expect.element(screen.getByRole("status").getByText("Deployed to project")).toBeVisible();
    await expect.element(button("Check agent discovery")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    if (path.startsWith("F:")) {
      await page.getByRole("combobox", { name: "Choose a T3 project" }).click();
      await page.getByRole("option", { name: /second/ }).click();
      await button("Check agent discovery").click();
      await expect
        .element(page.getByRole("dialog").getByText("second-project-skill"))
        .toBeVisible();
      await button("Close").click();
    } else {
      await expect
        .element(screen.getByText(/T3 can’t check whether Codex can see this skill/))
        .toBeVisible();
      await expect
        .element(screen.getByText("Add project → Office PC → Local folder"))
        .toBeVisible();
      using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      await button("Copy path").click();
      expect(write).toHaveBeenCalledExactlyOnceWith(path);
      await expect.element(button("Open project skills")).not.toBeInTheDocument();
    }
  }
});

it("uses the selected copy for toggles and removal, preserves a stale snapshot read-only", async () => {
  let entries = files;
  let offline = false;
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "inspect")
      return offline
        ? { status: "error", message: "Device offline" }
        : { status: "snapshot", snapshot: snapshot(target, entries) };
    if (request.kind === "detail")
      return { status: "detail", skillId: request.skillId, markdown: "Central instructions" };
    if (request.kind === "preview")
      return {
        status: "preview",
        project,
        skill: request.skillId,
        action: request.action,
        agent: request.agent,
        paths: [files[0]!.path],
        ticket: request.action,
        expiresAt: 123,
      };
    if (request.kind === "execute") {
      entries =
        request.ticket === "undeploy"
          ? entries.slice(1)
          : entries.map((entry, i) =>
              i === 0 ? { ...entry, enabled: request.ticket === "enable" } : entry,
            );
      return { status: "applied", snapshot: snapshot(target, entries) };
    }
    throw new Error("Unexpected request");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title={project.name} />,
  );
  await expect.element(screen.getByText("statement-check")).toBeVisible();

  await button("Discovered skills").click();
  await expect.element(page.getByText("t3-discovery")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await button("statement-check").click();
  await expect.element(page.getByText("Central instructions")).toBeVisible();
  await expect.element(page.getByText(files[0]!.path)).toBeVisible();
  await button("Close").click();
  for (const confirmation of ["Confirm disabling", "Confirm enabling", "Confirm removal"]) {
    if (confirmation === "Confirm removal")
      await screen.getByRole("button", { name: "Remove deployment" }).first().click();
    else await screen.getByRole("switch").first().click();
    await button("Preview changes").click();
    await button(confirmation).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  }
  await expect
    .element(screen.getByRole("button", { name: "statement-check" }))
    .not.toBeInTheDocument();
  offline = true;
  await button("Refresh skills").click();
  await expect.element(screen.getByRole("alert").getByText("Device offline")).toBeVisible();
  await expect.element(button("Add skills")).toBeDisabled();
  await expect.element(screen.getByRole("switch").first()).toBeDisabled();
});
it("falls back to read-only T3 discovery when Infra does not know this project", async () => {
  const bridge: SkillManagerBridge = async () => ({
    status: "snapshot",
    snapshot: {
      ...snapshot(target),
      project: null,
      capabilities: { deploy: false, undeploy: false, toggle: false },
    },
  });
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title={project.name} />,
  );
  await expect.element(screen.getByText("t3-discovery")).toBeVisible();
  await expect.element(button("Add skills")).toBeDisabled();
  await expect.element(screen.getByRole("switch")).not.toBeInTheDocument();
});

it("locks project actions after an interrupted confirmation until the user reads the project again", async () => {
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot(target) };
    if (request.kind === "preview")
      return {
        status: "preview",
        project,
        skill: request.skillId,
        agent: request.agent,
        action: request.action,
        paths: [files[0]!.path],
        expiresAt: 123,
        ticket: "one-use",
      };
    throw new Error("Lost connection");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title={project.name} />,
  );
  await expect.element(button("Add skills")).toBeEnabled();
  await button("Add skills").click();
  await button("statement-check").click();
  await button("Preview changes").click();
  await button("Confirm deployment").click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(button("Add skills")).toBeDisabled();
  await button("Refresh skills").click();
  await expect.element(button("Add skills")).toBeEnabled();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("keeps a restricted preview open, but locks the snapshot when the next preview loses its connection", async () => {
  let connected = true;
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "inspect")
      return { status: "snapshot", snapshot: snapshot(target, [files[0]!]) };
    return connected
      ? { status: "unsupported", message: "Shared directory" }
      : { status: "error", message: "SSH unavailable" };
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title={project.name} />,
  );
  await screen.getByRole("switch").click();
  await button("Preview changes").click();
  await expect.element(page.getByRole("dialog").getByText("Shared directory")).toBeVisible();
  connected = false;
  await button("Preview changes").click();
  await expect.element(screen.getByRole("alert").getByText("SSH unavailable")).toBeVisible();
  await expect.element(screen.getByRole("alert").getByText(/Last read/)).toBeVisible();
  await expect.element(screen.getByRole("switch")).toBeDisabled();
  await expect.element(button("Add skills")).toBeDisabled();
});

it("checks sync only on demand, blocks conflicts, and refreshes Windows without assuming the libraries match", async () => {
  let conflict = true;
  let pulled = false;
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "inspect")
      return {
        status: "snapshot",
        snapshot: { ...snapshot(center), library: pulled ? library : library.slice(1) },
      };
    if (request.kind === "syncPreview")
      return {
        status: "syncPreview",
        expiresAt: 123,
        ticket: conflict ? null : "library-ticket",
        sync: {
          missing: [
            { id: "local-1", name: "statement-check" },
            { id: "local-2", name: "pending-private" },
          ],
          version: conflict ? "different" : "same",
          blocked: conflict ? "conflict" : null,
          behind: conflict ? 2 : 0,
        },
      };
    if (request.kind === "syncExecute" && request.ticket === "library-ticket") {
      pulled = true;
      return {
        status: "syncApplied",
        sync: {
          missing: [{ id: "local-2", name: "pending-private" }],
          version: "unknown",
          blocked: null,
          behind: 0,
        },
      };
    }
    throw new Error("Unexpected request");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={center} title="Skill center" />,
  );
  await expect.element(button("Check sync")).toBeEnabled();
  await expect.element(screen.getByText("statement-check")).not.toBeInTheDocument();
  await button("Check sync").click();
  await expect
    .element(page.getByText(/2 commits behind the last known upstream revision/))
    .toBeVisible();
  await expect.element(page.getByText(/Resolve the library conflicts/)).toBeVisible();
  await expect.element(button("Confirm full library sync")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  conflict = false;
  await button("Check sync").click();
  await expect
    .element(page.getByText(/The latest remote revision has not been checked/))
    .toBeVisible();
  await expect.element(page.getByText(/Projects linked to the central library/)).toBeVisible();
  await expect.element(page.getByText(/Pull and merge the entire private library/)).toBeVisible();
  await expect.element(page.getByRole("dialog").getByText("statement-check")).toBeVisible();
  expect(pulled).toBe(false);
  await button("Confirm full library sync").click();
  await expect.element(page.getByText(/The library versions could not be compared/)).toBeVisible();
  await expect.element(page.getByRole("dialog").getByText("pending-private")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect.element(screen.getByText("statement-check")).toBeVisible();
});

it("keeps the selected Windows target on failure and distinguishes unread data from an empty library", async () => {
  const device = { ...center, machine: "CAMUSZHANG" };
  const pending = Promise.withResolvers<void>();
  let attempt = 0;
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind !== "inspect" || request.target.machine !== device.machine)
      throw new Error("Unexpected target");
    await pending.promise;
    attempt++;
    if (attempt === 1)
      return {
        status: "error",
        message:
          "Unable to read or safely change this target. Check its connection, registered project and Infra CLI.",
      };
    if (attempt === 2) return { status: "error", code: "ssh_connect", message: "SSH unavailable" };
    return { status: "snapshot", snapshot: { ...snapshot(device), library: [] } };
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={device} title="Skill center" />,
  );
  await expect.element(screen.getByRole("status")).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "Skill center", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText(/0 globally deployed skills/)).not.toBeInTheDocument();
  pending.resolve();
  const alert = screen.getByRole("alert");
  await expect.element(alert.getByText(/CAMUSZHANG/)).toBeVisible();
  await expect.element(alert.getByText(/Check the device connection and Infra CLI/)).toBeVisible();
  await expect.element(screen.getByText(/0 globally deployed skills/)).not.toBeInTheDocument();
  await expect.element(screen.getByText(/No matching skills/)).not.toBeInTheDocument();
  await button("Retry").click();
  await expect.element(alert.getByText(/Could not connect over SSH/)).toBeVisible();
  await button("Retry").click();
  await expect.element(screen.getByText(/0 globally deployed skills/)).toBeVisible();
  await expect.element(alert).not.toBeInTheDocument();
});

const readAt = Date.UTC(2025, 8, 10, 11);
const cachedLibrary = Array.from({ length: 55 }, (_, index) => ({
  ...library[0]!,
  id: "cached-" + index,
  name: "cached-" + index,
  tags: [index % 2 ? "Finance" : "Data"],
}));

it("makes 55 cached skills searchable before verification and preserves the filters on readback", async () => {
  const live = Promise.withResolvers<void>();
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached")
      return {
        status: "cached",
        readAt,
        snapshot: { ...snapshot(center), library: cachedLibrary },
      };
    if (request.kind !== "inspect") throw new Error("Unexpected request");
    await live.promise;
    return {
      status: "snapshot",
      snapshot: {
        ...snapshot(center),
        library: cachedLibrary.map((skill) => ({
          ...skill,
          description: "Verified " + skill.name,
        })),
      },
    };
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={center} title="Skill center" />,
  );
  await expect.element(button("cached-54")).toBeInTheDocument();
  await expect.element(screen.getByText(/55 globally deployed skills/)).toBeVisible();
  await expect
    .element(screen.getByText(new Date(readAt).toLocaleString(), { exact: false }))
    .toBeVisible();
  await expect.element(button("Check sync")).toBeDisabled();
  await expect.element(button("Deploy to project")).toBeDisabled();
  const search = screen.getByRole("searchbox");
  const original = button("cached-0").element();
  await search.fill("cached-5");
  await expect.element(button("cached-0")).not.toBeInTheDocument();
  await button("Data").click();
  await expect.element(button("cached-54")).toBeVisible();
  await expect.element(button("cached-51")).not.toBeInTheDocument();
  live.resolve();
  await expect.element(button("Deploy to project")).toBeEnabled();
  await expect.element(search).toHaveValue("cached-5");
  await expect.element(screen.getByText("Verified cached-54")).toBeVisible();
  await expect.element(button("cached-51")).not.toBeInTheDocument();
  await search.fill("");
  await expect.element(screen.getByText("Verified cached-0")).toBeVisible();
  expect(button("cached-0").element()).toBe(original);
});

it("keeps offline history read-only and never requests live details", async () => {
  const requests: string[] = [];
  const bridge: SkillManagerBridge = async (request) => {
    requests.push(request.kind);
    return { status: "cached", readAt, snapshot: snapshot(center) };
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={center} title="Skill center" offline />,
  );
  await expect.element(screen.getByText("statement-check")).toBeVisible();
  await expect.element(button("Deploy to project")).toBeDisabled();
  await button("statement-check").click();
  await expect.element(page.getByRole("dialog").getByText(/Connect to the device/)).toBeVisible();
  expect(requests).toEqual(["cached"]);
});

it("forces a live refresh and discards earlier reads that complete after it", async () => {
  const late = Promise.withResolvers<void>();
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "cached", readAt, snapshot: snapshot(center) };
    if (request.kind !== "inspect") throw new Error("Unexpected request");
    if (!request.force) await late.promise;
    return {
      status: "snapshot",
      snapshot: { ...snapshot(center), library: request.force ? library.slice(1) : library },
    };
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={center} title="Skill center" />,
  );
  await expect.element(screen.getByText("statement-check")).toBeVisible();
  await button("Refresh skills").click();
  await expect.element(button("Deploy to project")).toBeEnabled();
  late.resolve();
  await button("List view").click();
  await expect.element(button("statement-check")).not.toBeInTheDocument();
  await expect.element(button("freight-match")).toBeVisible();
});

it.each(["snapshot", "identity_mismatch", "ssh_disconnected"] as const)(
  "handles a cache read after %s",
  async (outcome) => {
    const cache = Promise.withResolvers<void>();
    const bridge: SkillManagerBridge = async (request) => {
      if (request.kind === "cached") {
        await cache.promise;
        return { status: "cached", snapshot: snapshot(center), readAt };
      }
      if (outcome === "snapshot")
        return { status: "snapshot", snapshot: { ...snapshot(center), library: library.slice(1) } };
      return { status: "error", code: outcome, message: "Unavailable" };
    };
    await using screen = await render(
      <SkillWorkspace bridge={bridge} target={center} title="Skill center" />,
    );
    if (outcome === "snapshot") await expect.element(button("Deploy to project")).toBeEnabled();
    else await expect.element(screen.getByRole("alert")).toBeVisible();
    cache.resolve();
    if (outcome === "ssh_disconnected") {
      await expect.element(button("statement-check")).toBeVisible();
      await expect.element(button("Deploy to project")).toBeDisabled();
    } else {
      if (outcome === "snapshot") await button("List view").click();
      else
        await expect.element(screen.getByRole("alert").getByText(/device binding/)).toBeVisible();
      await expect.element(button("statement-check")).not.toBeInTheDocument();
    }
  },
);

it("preserves the search across reconnects but drops pending changes until reverified", async () => {
  const live = Promise.withResolvers<void>();
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind !== "inspect") throw new Error("Unexpected write");
    if (request.force) await live.promise;
    return { status: "snapshot", snapshot: snapshot(center) };
  };
  const view = (offline: boolean) => (
    <SkillWorkspace bridge={bridge} target={center} title="Skill center" offline={offline} />
  );
  await using screen = await render(view(false));
  const search = screen.getByRole("searchbox");
  await search.fill("statement");
  await button("List view").click();
  await button("Deploy").click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await screen.rerender(view(true));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(button("Deploy")).toBeDisabled();
  await screen.rerender(view(false));
  await expect.element(button("Deploy")).toBeDisabled();
  live.resolve();
  await expect.element(button("Deploy")).toBeEnabled();
  await expect.element(search).toHaveValue("statement");
  await expect.element(button("List view")).toHaveAttribute("aria-pressed", "true");
});

it("allows only forced Infra reads while T3 is offline and the device is bound", async () => {
  const bound = { ...center, bindingId: "pc-1" };
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached")
      return { status: "cached", readAt, snapshot: { ...snapshot(bound), library: [] } };
    if (request.kind === "inspect" && request.force)
      return { status: "snapshot", snapshot: snapshot(bound), readAt: readAt + 60000 };
    throw new Error("Unexpected request");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={bound} title="Skill center" offline />,
  );
  await expect.element(screen.getByText(/0 globally deployed skills/)).toBeVisible();
  await button("Refresh Infra").click();
  await expect.element(button("statement-check")).toBeVisible();
  await expect.element(screen.getByText(/Agent visibility unverified/)).toBeVisible();
  await expect.element(button("Deploy to project")).toBeDisabled();
  await expect.element(button("Check sync")).toBeDisabled();
});

it("restores each binding's search, filter and view within this page only", async () => {
  const views = new Map();
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "inspect")
      return { status: "snapshot", snapshot: snapshot(request.target) };
    return { status: "miss" };
  };
  const view = (bindingId: string) => (
    <SkillWorkspace
      views={views}
      bridge={bridge}
      target={{ ...center, bindingId }}
      key={bindingId}
      title="Skill center"
    />
  );
  await using screen = await render(view("one"));
  await screen.getByRole("searchbox").fill("check");
  await button("Finance").click();
  await button("List view").click();
  await screen.rerender(view("two"));
  await expect.element(screen.getByRole("searchbox")).toHaveValue("");
  await expect.element(button("Card view")).toHaveAttribute("aria-pressed", "true");
  await screen.rerender(view("one"));
  await expect.element(screen.getByRole("searchbox")).toHaveValue("check");
  await expect.element(button("List view")).toHaveAttribute("aria-pressed", "true");
  await screen.getByRole("searchbox").fill("");
  await expect.element(button("statement-check")).toBeVisible();
  await expect.element(button("freight-match")).not.toBeInTheDocument();
});

it("hides filtered project skills from layout and accessibility, then restores the same controls", async () => {
  const bridge: SkillManagerBridge = async (request) =>
    request.kind === "inspect"
      ? { status: "snapshot", snapshot: snapshot(target, files) }
      : { status: "miss" };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title={project.name} />,
  );
  const search = screen.getByRole("searchbox");
  await expect.element(button("freight-match")).toBeVisible();
  const original = button("freight-match").element();
  await search.fill("statement");
  await expect.element(button("statement-check")).toBeVisible();
  await expect.element(button("freight-match")).not.toBeInTheDocument();
  expect(original.getClientRects()).toHaveLength(0);
  expect(screen.getByRole("switch").elements()).toHaveLength(1);
  await search.fill("");
  await expect.element(button("freight-match")).toBeVisible();
  expect(button("freight-match").element()).toBe(original);
  expect(screen.getByRole("switch").elements()).toHaveLength(files.length);
});

const compare = "Compare project copy · lark-sheets";
const copy = files[2]!;
const diff = {
  status: "copyPreview" as const,
  skill: copy.name,
  agent: copy.agent,
  path: copy.path,
  added: ["docs/new.txt"],
  modified: ["SKILL.md"],
  removed: ["old.txt"],
  blocked: null,
  ticket: "one-use",
  expiresAt: 4102444800000,
};

it("previews one selected project agent and verifies its disabled copy after confirmation", async () => {
  const item = { ...copy, enabled: false };
  const other = { ...item, agent: "claude", path: project.path + "/.claude/skills/" + item.name };
  const initial = snapshot(target, [item, other, files[4]!]);
  const data = {
    ...initial,
    agents: [
      ...initial.agents,
      { ...initial.agents[0]!, key: "claude", name: "Claude", sharedBy: ["claude"] },
    ],
  };
  const execute = vi.fn();
  const bridge: SkillManagerBridge = async (input) => {
    if (input.kind === "inspect") return { status: "snapshot", snapshot: data };
    if (
      input.kind === "copyPreview" &&
      input.agent === "codex" &&
      input.target.projectId === target.projectId &&
      input.skillId === copy.matchedSkillId
    )
      return diff;
    if (input.kind === "copyExecute" && input.ticket === diff.ticket) {
      execute();
      return {
        status: "applied",
        snapshot: { ...data, projectSkills: [{ ...item, syncStatus: "in_sync" }, other] },
      };
    }
    return { status: "miss" };
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Reports" />,
  );
  await button(compare).click();
  await expect.element(button("Compare project copy · warehouse-audit")).not.toBeInTheDocument();
  await page.getByRole("combobox", { name: "Target agent" }).click();
  await page.getByRole("option", { name: "Codex" }).click();
  for (const path of [copy.path, "docs/new.txt", "SKILL.md", "old.txt"])
    await expect.element(page.getByText(path, { exact: true })).toBeVisible();
  expect(execute).not.toHaveBeenCalled();
  await button("Update project copy").click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(execute).toHaveBeenCalledTimes(1);
  await expect.element(screen.getByText("Project copy updated.")).toBeVisible();
});

it("does not update a modified copy, a mismatched path or a dismissed late preview", async () => {
  const late = Promise.withResolvers<typeof diff>();
  let attempt = 0;
  const bridge: SkillManagerBridge = async (input) => {
    if (input.kind === "inspect") return { status: "snapshot", snapshot: snapshot(target, [copy]) };
    if (input.kind === "copyPreview") {
      attempt++;
      if (attempt === 1) return late.promise;
      if (attempt === 2) return { ...diff, blocked: "modified" };
      return { ...diff, path: "D:/other" };
    }
    return { status: "miss" };
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Reports" />,
  );
  await button(compare).click();
  await vi.waitFor(() => expect(attempt).toBe(1));
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
  await button(compare).click();
  await expect.element(page.getByText("Local changes are protected.")).toBeVisible();
  late.resolve(diff);
  await expect.element(button("Update project copy")).not.toBeInTheDocument();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
  await button(compare).click();
  await expect.element(page.getByText("The destination did not match the preview.")).toBeVisible();
  await expect.element(button("Update project copy")).not.toBeInTheDocument();
  await expect.element(screen.getByText(copy.name, { exact: true })).toBeInTheDocument();
});

it("blocks repeated writes and locks the project if copy readback points elsewhere", async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<SkillManagerBridge>>>();
  const execute = vi.fn(() => pending.promise);
  const bridge: SkillManagerBridge = async (input) => {
    if (input.kind === "inspect") return { status: "snapshot", snapshot: snapshot(target, [copy]) };
    if (input.kind === "copyPreview") return diff;
    if (input.kind === "copyExecute") return execute();
    return { status: "miss" };
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Reports" />,
  );
  await button(compare).click();
  await button("Update project copy").click();
  await expect.element(button("Applying…")).toBeDisabled();
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: "Close" }))
    .toBeDisabled();
  pending.resolve({
    status: "applied",
    snapshot: snapshot(target, [{ ...copy, syncStatus: "in_sync", path: "D:/other" }]),
  });
  await expect
    .element(screen.getByRole("alert").getByText(/Could not verify the project copy/))
    .toBeVisible();
  await expect.element(button(compare)).toBeDisabled();
  expect(execute).toHaveBeenCalledTimes(1);
});
