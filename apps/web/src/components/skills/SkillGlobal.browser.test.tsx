import type {
  SkillManagerBridge,
  SkillManagerSnapshot,
  SkillManagerTarget,
} from "@t3tools/contracts";
import { SHARED_GLOBAL_SKILL_TARGET } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SkillWorkspace } from "./SkillWorkspace";
import "../../index.css";

vi.mock("~/state/entities", () => ({ useProjects: () => [] }));
vi.mock("~/state/query", () => ({ useEnvironmentQuery: () => ({ refresh: () => {} }) }));

const target: SkillManagerTarget = {
  machine: "CAMUSZHANG",
  environmentId: "win",
  platform: "windows",
  bindingId: "local-pc",
};
const name = "spotlight-tutorial";
const dir = "C:/Users/test/.codex/skills";
const path = dir + "/" + name;
const agent = {
  key: "codex",
  name: "Codex",
  installed: true,
  enabled: true,
  skillsDir: dir,
  sharedBy: ["codex", "other"],
};
const snapshot = (deployedTo: string[], shared = false): SkillManagerSnapshot => ({
  target,
  machine: target.machine,
  projects: [],
  project: null,
  projectSkills: [],
  presets: [],
  capabilities: { deploy: true, undeploy: false, toggle: false, global: true },
  agents: shared
    ? [agent, { ...agent, key: "other", name: "Other", installed: false }]
    : [{ ...agent, sharedBy: ["codex"] }],
  library: [
    {
      id: "skill-id",
      name,
      path: "C:/Library/" + name,
      description: "Tutorial",
      tags: [],
      presetIds: [],
      deployedTo,
      enabled: true,
    },
  ],
});
const button = (name: string) => page.getByRole("button", { name, exact: true });
const dialog = page.getByRole("dialog");

const deploy = button("Deploy globally to Codex");
const remove = button("Remove global deployment from Codex");
function preview(action: "deploy" | "undeploy", shared = false) {
  return {
    status: "globalPreview" as const,
    action,
    skill: name,
    agent: "codex",
    sharedBy: shared ? agent.sharedBy : ["codex"],
    ticket: action,
    paths: [path],
    expiresAt: 4102444800000,
  };
}

it("toggles the agent icon in cards and lists without opening a dialog or losing search", async () => {
  const operations: string[] = [];
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([]) };
    if (request.kind === "globalPreview") {
      operations.push("check:" + request.action);
      expect(request.target).toEqual(target);
      expect(request.agent).toBe("codex");
      expect(request.skillId).toBe("skill-id");
      return preview(request.action);
    }
    if (request.kind === "execute") {
      operations.push(request.ticket);
      return {
        status: "applied",
        snapshot: snapshot(request.ticket === "deploy" ? ["codex"] : []),
      };
    }
    throw new Error("Unexpected project operation");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title="Skill center" />,
  );
  await expect.element(button("Deploy to project")).toBeEnabled();
  await expect.element(deploy).toBeEnabled();
  await expect.element(button("Global deployment")).not.toBeInTheDocument();
  await expect.element(button("Manage global deployment")).not.toBeInTheDocument();
  const search = screen.getByRole("searchbox", { name: "Search skills" });
  await search.fill("spotlight");
  await expect.element(deploy).toHaveAttribute("aria-pressed", "false");
  await deploy.hover();
  await expect.element(page.getByText(/All projects on this device/)).toBeVisible();
  await deploy.click();
  await expect.element(remove).toHaveAttribute("aria-pressed", "true");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByText(/1 globally deployed skills/)).toBeVisible();
  await button("List view").click();
  await remove.hover();
  await expect
    .element(
      page.getByText(
        /Only the global link is removed. The central skill and project copies are kept/,
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByText(/Infra may also update this agent’s setting in the active preset/))
    .toBeVisible();
  await remove.click();
  await expect.element(deploy).toHaveAttribute("aria-pressed", "false");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByText(/0 globally deployed skills/)).toBeVisible();
  await expect.element(search).toHaveValue("spotlight");
  deploy.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(remove).toBeEnabled();
  remove.element().focus();
  await userEvent.keyboard("{Space}");
  await expect.element(deploy).toBeEnabled();
  expect(operations).toEqual([
    "check:deploy",
    "deploy",
    "check:undeploy",
    "undeploy",
    "check:deploy",
    "deploy",
    "check:undeploy",
    "undeploy",
  ]);
});

it("toggles Globe independently of Agent icons and updates the shared status", async () => {
  const mac = { ...target, platform: "darwin" as const, machine: "Mac" };
  const sharedSkillsDir = "/Users/test/.agents/skills";
  const read = (globallyShared: boolean): SkillManagerSnapshot => {
    const base = snapshot([]);
    return {
      ...base,
      target: mac,
      machine: mac.machine,
      sharedSkillsDir,
      library: base.library.map((skill) => ({
        ...skill,
        path: "/Library/" + name,
        globallyShared,
      })),
    };
  };
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: read(false) };
    if (request.kind === "globalPreview") {
      expect(request.agent).toBe(SHARED_GLOBAL_SKILL_TARGET);
      return {
        ...preview(request.action),
        agent: request.agent,
        sharedBy: [],
        paths: [sharedSkillsDir + "/" + name],
      };
    }
    if (request.kind === "execute")
      return { status: "applied", snapshot: read(request.ticket === "deploy") };
    throw new Error("Unexpected operation");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={mac} title="Skill center" />,
  );
  const share = button("Global sharing");
  const shared = button("Globally shared");
  await expect.element(share).toHaveAttribute("aria-pressed", "false");
  await share.click();
  await expect.element(shared).toHaveAttribute("aria-pressed", "true");
  await expect.element(deploy).toHaveAttribute("aria-pressed", "false");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByText(/1 globally deployed skills/)).toBeVisible();
  await button("List view").click();
  await shared.click();
  await expect.element(share).toHaveAttribute("aria-pressed", "false");
  await expect.element(screen.getByText(/0 globally deployed skills/)).toBeVisible();
});

it("requires confirmation for a shared directory, including removal, and respects cancellation", async () => {
  const writes: string[] = [];
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([], true) };
    if (request.kind === "globalPreview") return preview(request.action, true);
    if (request.kind === "execute") {
      writes.push(request.ticket);
      return {
        status: "applied",
        snapshot: snapshot(request.ticket === "deploy" ? ["codex"] : [], true),
      };
    }
    throw new Error("Unexpected project request");
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Skill center" />,
  );
  await expect.element(screen.getByText(name)).toBeVisible();
  await deploy.click();
  await expect.element(dialog.getByText(path)).toBeVisible();
  await expect.element(dialog.getByText(/Other/)).toBeVisible();
  await expect.element(dialog.getByText(/CAMUSZHANG/)).toBeVisible();
  await expect.element(dialog.getByRole("combobox")).not.toBeInTheDocument();
  await button("Cancel").click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(writes).toEqual([]);
  await deploy.click();
  await button("Confirm deployment").click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(remove).toHaveAttribute("aria-pressed", "true");
  await remove.click();
  await expect.element(dialog.getByText(/project copies/)).toBeVisible();
  expect(writes).toEqual(["deploy"]);
  await button("Confirm removal").click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(deploy).toHaveAttribute("aria-pressed", "false");
  expect(writes).toEqual(["deploy", "undeploy"]);
});

it("locks global deployment on unverified history and failed readback without showing success", async () => {
  const live = Promise.withResolvers<void>();
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "cached", snapshot: snapshot([]), readAt: 123 };
    if (request.kind === "inspect") {
      await live.promise;
      return { status: "snapshot", snapshot: snapshot([]) };
    }
    if (request.kind === "globalPreview") return preview(request.action);
    if (request.kind === "execute") return { status: "applied", snapshot: snapshot([]) };
    throw new Error("Unexpected project request");
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Skill center" />,
  );
  await expect.element(deploy).toBeDisabled();
  live.resolve();
  await deploy.click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(deploy).toBeDisabled();
  await expect.element(deploy).toHaveAttribute("aria-pressed", "false");
  await expect.element(remove).not.toBeInTheDocument();
  await button("Refresh skills").click();
  await expect.element(deploy).toBeEnabled();
});

it("keeps global sharing separate from the selected project's agent directory", async () => {
  const project = { name: "财务AI武器库", id: "reports", path: "D:/财务AI武器库", exists: true };
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect")
      return {
        status: "snapshot",
        snapshot: { ...snapshot(["codex"], true), projects: [project] },
      };
    if (request.kind === "preview") {
      expect(request.target).toEqual({ ...target, projectPath: project.path });
      return {
        status: "preview",
        ticket: "project",
        skill: name,
        agent: "codex",
        project,
        action: "deploy",
        paths: [project.path + "/.codex/skills/" + name],
        expiresAt: 123,
      };
    }
    throw new Error("Unexpected write");
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Skill center" />,
  );
  await screen.getByRole("button", { name: "Deploy", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Target project" }).click();
  await page.getByRole("option", { name: /财务AI武器库/ }).click();
  await button("Preview changes").click();
  await expect.element(dialog.getByText(project.path + "/.codex/skills/" + name)).toBeVisible();
  await expect.element(button("Confirm deployment")).toBeEnabled();
});

it("prevents repeated clicks while checking or applying and waits for readback before lighting the icon", async () => {
  function repeatClick() {
    const icon = deploy.element();
    if (!(icon instanceof HTMLButtonElement)) throw new Error("Expected an agent button");
    icon.click();
  }
  const check = Promise.withResolvers<void>();
  const apply = Promise.withResolvers<void>();
  const operations: string[] = [];
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([]) };
    operations.push(request.kind);
    if (request.kind === "globalPreview") {
      await check.promise;
      return preview(request.action);
    }
    if (request.kind === "execute") {
      await apply.promise;
      return { status: "applied", snapshot: snapshot(["codex"]) };
    }
    throw new Error("Unexpected operation");
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Skill center" />,
  );
  await deploy.click();
  await expect.element(screen.getByRole("status")).toHaveTextContent("Checking…");
  await expect.element(deploy).toHaveAttribute("aria-busy", "true");
  await expect.element(deploy).toBeDisabled();
  repeatClick();
  expect(operations).toEqual(["globalPreview"]);
  check.resolve();
  await expect.element(screen.getByRole("status")).toHaveTextContent("Applying…");
  await expect.element(deploy).toHaveAttribute("aria-pressed", "false");
  await expect.element(deploy).toBeDisabled();
  repeatClick();
  apply.resolve();
  await expect.element(remove).toBeEnabled();
  expect(operations).toEqual(["globalPreview", "execute"]);
});

it("discards late approvals after going offline or switching the pairing", async () => {
  for (const offline of [true, false]) {
    const gate = Promise.withResolvers<void>();
    const writes: string[] = [];
    const bridge: SkillManagerBridge = async (request) => {
      if (request.kind === "cached") return { status: "miss" };
      if (request.kind === "inspect")
        return { status: "snapshot", snapshot: { ...snapshot([]), target: request.target } };
      if (request.kind === "globalPreview") {
        await gate.promise;
        return preview(request.action);
      }
      if (request.kind === "execute") writes.push(request.ticket);
      throw new Error("Unexpected write");
    };
    const view = (device: SkillManagerTarget, disconnected = false) => (
      <SkillWorkspace
        key={device.bindingId}
        target={device}
        bridge={bridge}
        title="Skill center"
        offline={disconnected}
      />
    );
    await using screen = await render(view(target));
    await deploy.click();
    await expect.element(deploy).toHaveAttribute("aria-busy", "true");
    await screen.rerender(
      offline ? view(target, true) : view({ ...target, bindingId: "new-pairing" }),
    );
    gate.resolve();
    await button("List view").click();
    if (offline) await expect.element(deploy).toBeDisabled();
    else await expect.element(deploy).toBeEnabled();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(writes).toEqual([]);
  }
});

it("never automatically applies a preview for a different destination", async () => {
  const writes: string[] = [];
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([]) };
    if (request.kind === "globalPreview")
      return { ...preview(request.action), paths: ["D:/Other/" + name] };
    if (request.kind === "execute") writes.push(request.ticket);
    throw new Error("Unexpected write");
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Skill center" />,
  );
  await deploy.click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(deploy).toBeDisabled();
  expect(writes).toEqual([]);
});

it("expands and collapses additional agents in place without opening another picker", async () => {
  const agents = Array.from({ length: 7 }, (_, i) => ({
    ...agent,
    key: "agent-" + i,
    name: "Agent " + i,
    sharedBy: ["agent-" + i],
    skillsDir: "C:/Agent" + i + "/skills",
  }));
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect")
      return { status: "snapshot", snapshot: { ...snapshot([]), agents } };
    throw new Error("Unexpected operation");
  };
  await using screen = await render(
    <SkillWorkspace target={target} bridge={bridge} title="Skill center" />,
  );
  const icons = screen.getByRole("button", { name: /Deploy globally to Agent/ });
  await expect.element(button("Show more agents")).toBeVisible();
  expect(icons.all()).toHaveLength(6);
  await button("Show more agents").click();
  expect(icons.all()).toHaveLength(7);
  await expect.element(dialog).not.toBeInTheDocument();
  await button("Show fewer agents").click();
  expect(icons.all()).toHaveLength(6);
});

const deleteSkill = button("Delete skill · " + name);
const deletePreview = {
  status: "deletePreview" as const,
  skillId: "skill-id",
  skill: name,
  path: "C:/Library/" + name,
  agents: [],
  ticket: "remove-one",
  expiresAt: 4102444800000,
};

it("allows cancelling a central deletion and removes the card only after confirmed readback", async () => {
  const writes: string[] = [];
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([]) };
    if (request.kind === "deletePreview" && request.skillId === "skill-id") return deletePreview;
    if (request.kind === "deleteExecute") {
      writes.push(request.ticket);
      return { status: "applied", snapshot: { ...snapshot([]), library: [] } };
    }
    throw new Error("Unexpected request");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title="Skill center" />,
  );
  await deleteSkill.click();
  await expect.element(dialog.getByText(deletePreview.path)).toBeVisible();
  await expect.element(button("Delete skill")).toBeEnabled();
  await button("Cancel").click();
  expect(writes).toEqual([]);
  await button("List view").click();
  const search = screen.getByRole("searchbox", { name: "Search skills" });
  await search.fill("spotlight");
  await deleteSkill.click();
  await button("Delete skill").click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(deleteSkill).not.toBeInTheDocument();
  await expect.element(search).toHaveValue("spotlight");
  expect(writes).toEqual(["remove-one"]);
});

it("withholds deletion for remaining deployments and mismatched previews", async () => {
  let blocked = true;
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([]) };
    if (request.kind === "deletePreview")
      return blocked
        ? { ...deletePreview, agents: ["codex"], ticket: null }
        : { ...deletePreview, path: "C:/other" };
    throw new Error("Unexpected request");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title="Skill center" />,
  );
  await deleteSkill.click();
  await expect.element(dialog.getByText("Codex")).toBeVisible();
  await expect.element(button("Delete skill")).not.toBeInTheDocument();
  await button("Cancel").click();
  blocked = false;
  await deleteSkill.click();
  await expect.element(dialog.getByRole("alert")).toBeVisible();
  await expect.element(button("Delete skill")).toBeDisabled();
  await screen.rerender(
    <SkillWorkspace bridge={bridge} target={target} title="Skill center" offline />,
  );
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(deleteSkill).toBeDisabled();
});

it("keeps the skill read-only when the deletion readback still contains it", async () => {
  const bridge: SkillManagerBridge = async (request) => {
    if (request.kind === "cached") return { status: "miss" };
    if (request.kind === "inspect") return { status: "snapshot", snapshot: snapshot([]) };
    if (request.kind === "deletePreview") return deletePreview;
    if (request.kind === "deleteExecute") return { status: "applied", snapshot: snapshot([]) };
    throw new Error("Unexpected request");
  };
  await using screen = await render(
    <SkillWorkspace bridge={bridge} target={target} title="Skill 中心" />,
    { locale: "zh" },
  );
  const action = button("删除技能 · " + name);
  await expect.element(action).toBeEnabled();
  await action.click();
  await expect.element(button("删除技能")).toBeEnabled();
  await button("删除技能").click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(action).toBeDisabled();
});
