import type { SkillManagerBridge, SkillManagerSnapshot } from "@t3tools/contracts";
import { it, expect } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SkillBatch } from "./SkillBatch";
import "../../index.css";
const target = {
  environmentId: "win",
  machine: "PC",
  platform: "windows",
  bindingId: "win-1",
} as const;
const data: SkillManagerSnapshot = {
  target,
  machine: "PC",
  project: null,
  projects: [],
  projectSkills: [],
  presets: [{ id: "p", name: "Monthly", skillCount: 2 }],
  capabilities: { deploy: true, undeploy: false, toggle: false, global: true },
  library: ["alpha", "beta"].map((id) => ({
    id,
    name: id,
    path: "C:/Library/" + id,
    description: null,
    tags: [],
    presetIds: ["p"],
    enabled: true,
    deployedTo: [],
  })),
  agents: ["one", "two"].map((key) => ({
    key,
    name: key,
    skillsDir: "C:/" + key,
    installed: true,
    enabled: true,
    sharedBy: [key],
  })),
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const check = (name: string) => page.getByRole("checkbox", { name, exact: true });
it("expands a preset once, checks each agent just before writing and only retries a definite failure", async () => {
  let latest = data;
  const calls: string[] = [];
  let refused = false;
  const bridge: SkillManagerBridge = async (req) => {
    if (req.kind === "inspect") return { status: "snapshot", snapshot: latest };
    if (req.kind === "globalPreview") {
      const ticket = req.skillId + "/" + req.agent;
      calls.push("preview " + ticket);
      if (ticket === "alpha/two" && !refused) {
        refused = true;
        return { status: "unsupported", message: "Directory busy" };
      }
      return {
        status: "globalPreview",
        action: req.action,
        ticket,
        agent: req.agent,
        skill: req.skillId,
        paths: ["C:/" + req.agent + "/" + req.skillId],
        sharedBy: [req.agent],
        expiresAt: 4102444800000,
      };
    }
    if (req.kind === "execute") {
      calls.push("execute " + req.ticket);
      const [id, key] = req.ticket.split("/");
      latest = {
        ...latest,
        library: latest.library.map((skill) =>
          skill.id === id ? { ...skill, deployedTo: [...skill.deployedTo, key!] } : skill,
        ),
      };
      return { status: "applied", snapshot: latest };
    }
    throw new Error("Unexpected");
  };
  await using screen = await render(
    <SkillBatch
      snapshot={data}
      bridge={bridge}
      locked={false}
      onRead={() => {}}
      onUnavailable={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Batch deployment" }).click();
  await button("Monthly").click();
  await expect.element(check("alpha")).toBeChecked();
  await check("one").click();
  await check("two").click();
  await button("Preview changes").click();
  await expect.element(button("Confirm deployment")).toBeEnabled();
  expect(calls).toEqual([]);
  await button("Confirm deployment").click();
  await expect.element(page.getByText("Directory busy")).toBeVisible();
  await button("Retry failed").click();
  await expect.element(page.getByText(/Verified · 4/)).toBeVisible();
  expect(calls).toEqual([
    "preview alpha/one",
    "execute alpha/one",
    "preview alpha/two",
    "preview beta/one",
    "execute beta/one",
    "preview beta/two",
    "execute beta/two",
    "preview alpha/two",
    "execute alpha/two",
  ]);
  await expect.element(button("Retry failed")).not.toBeInTheDocument();
});

it("stops after an uncertain removal and requires a refresh", async () => {
  const deployed = { ...data, library: data.library.map((s) => ({ ...s, deployedTo: ["one"] })) };
  const writes: string[] = [];
  const warnings: string[] = [];
  const bridge: SkillManagerBridge = async (req) => {
    if (req.kind === "inspect") return { status: "snapshot", snapshot: deployed };
    if (req.kind === "globalPreview")
      return {
        status: "globalPreview",
        action: req.action,
        ticket: req.skillId,
        agent: req.agent,
        skill: req.skillId,
        paths: ["C:/one/" + req.skillId],
        sharedBy: ["one"],
        expiresAt: 4102444800000,
      };
    if (req.kind === "execute") writes.push(req.ticket);
    return { status: "uncertain", message: "Disconnected" };
  };
  await using screen = await render(
    <SkillBatch
      snapshot={deployed}
      bridge={bridge}
      locked={false}
      onRead={() => {}}
      onUnavailable={(warning) => warnings.push(warning)}
    />,
  );
  await screen.getByRole("button", { name: "Batch deployment" }).click();
  await button("Remove").click();
  await button("Monthly").click();
  await check("one").click();
  await button("Preview changes").click();
  await expect.element(page.getByText("C:/one/alpha")).toBeVisible();
  await button("Confirm removal").click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Batch stopped. Refresh the library to verify the remaining changes.");
  await expect.element(page.getByText(/Not run · 1/)).toBeVisible();
  await expect.element(button("Retry failed")).not.toBeInTheDocument();
  expect(writes).toEqual(["alpha"]);
  expect(warnings).toHaveLength(1);
});
