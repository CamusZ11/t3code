import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { render } from "../../../test/render";
import * as queries from "../files/projectFilesQueryState";
import * as files from "./instructionFiles";
import * as access from "~/state/session";
import { useProject } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { requestConfirmDialog } from "~/confirmDialog";
import { InstructionsDocument, ProjectInstructionsPage } from "./ProjectInstructionsPage";

vi.mock(import("~/state/entities"), { spy: true });
vi.mock(import("~/state/environments"), { spy: true });
vi.mock(import("~/confirmDialog"), { spy: true });
vi.mock(import("../files/projectFilesQueryState"), { spy: true });
vi.mock(import("./instructionFiles"), { spy: true });
vi.mock(import("~/state/session"), { spy: true });

function setup(missing = false, writable = true) {
  vi.mocked(files.saveInstructions).mockResolvedValue("conflict");
  vi.mocked(access.useEnvironmentScope).mockReturnValue(writable);
  vi.mocked(queries.useProjectFileQuery).mockImplementation((_env, _cwd, path) => ({
    data:
      path === "AGENT.md" && !missing
        ? {
            relativePath: "AGENT.md",
            contents: "## Windows instructions\n\nKeep this project isolated.",
            byteLength: 58,
            truncated: false,
          }
        : null,
    isMissing: path === "AGENTS.md" || missing,
    error: null,
    readError: null,
    isNotFile: false,
    isFile: path === "AGENT.md" && !missing,
    isPending: false,
    refresh: () => {},
  }));
  vi.mocked(files.saveInstructions).mockClear();
  return scopeProjectRef(EnvironmentId.make("windows"), ProjectId.make("empty-project"));
}

describe("project instructions without a conversation", () => {
  it("saves to the singular file in the selected environment and retains the draft on conflict", async () => {
    const ref = setup();
    await using screen = await render(
      <InstructionsDocument projectRef={ref} cwd={"D:\\Work\\Same"} />,
    );
    await expect.element(screen.getByRole("textbox", { name: "AGENT.md" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Markdown source", exact: true }));
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Markdown source", exact: true }),
      "## Updated instructions",
    );
    expect(files.saveInstructions).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Preview Markdown" }));
    await expect
      .element(screen.getByRole("heading", { name: "Updated instructions" }))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
    expect(files.saveInstructions).toHaveBeenLastCalledWith(
      ref.environmentId,
      "D:\\Work\\Same",
      expect.objectContaining({ relativePath: "AGENT.md", contents: "## Updated instructions" }),
    );
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("The file changed elsewhere. Copy your draft before reopening the file.");
    await userEvent.click(screen.getByRole("button", { name: "Markdown source", exact: true }));
    await expect
      .element(screen.getByRole("textbox", { name: "Markdown source" }))
      .toHaveValue("## Updated instructions");
    expect(queries.useProjectFileQuery).toHaveBeenCalledWith(
      ref.environmentId,
      "D:\\Work\\Same",
      "AGENTS.md",
    );
  });
  it("does not create a file merely by opening an empty project", async () => {
    const ref = setup(true);
    await using screen = await render(
      <InstructionsDocument projectRef={ref} cwd={"D:\\Work\\Empty"} />,
    );
    const create = screen.getByRole("button", { name: "Create AGENTS.md" });
    await expect.element(create).toBeVisible();
    await userEvent.click(create);
    await expect.element(screen.getByRole("textbox", { name: "AGENTS.md" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Markdown source" }));
    await userEvent.fill(screen.getByRole("textbox", { name: "Markdown source" }), "## New file");
    await screen.rerender(
      <InstructionsDocument projectRef={ref} cwd={"D:\\Work\\Empty"} available={false} />,
    );
    await expect.element(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    vi.mocked(requestConfirmDialog).mockResolvedValue(false);
    void screen.router?.navigate({ href: "/skills" });
    await vi.waitFor(() => expect(requestConfirmDialog).toHaveBeenCalled());
    expect(screen.router?.state.location.pathname).toBe("/");
    await expect
      .element(screen.getByRole("textbox", { name: "Markdown source" }))
      .toHaveValue("## New file");
    expect(files.saveInstructions).not.toHaveBeenCalled();
  });
  it("retains the original root and draft when the project disappears or moves", async () => {
    const ref = setup();
    const project = {
      id: ref.projectId,
      environmentId: ref.environmentId,
      title: "Reports",
      workspaceRoot: "D:/Reports",
    };
    const current = vi.mocked(useProject, { partial: true });
    current.mockReturnValue(project);
    vi.mocked(useEnvironment, { partial: true }).mockReturnValue({
      label: "Windows",
      connection: { phase: "connected", error: null, traceId: null },
    });
    await using screen = await render(<ProjectInstructionsPage projectRef={ref} />);
    await userEvent.click(screen.getByRole("button", { name: "Markdown source" }));
    const source = screen.getByRole("textbox", { name: "Markdown source" });
    await userEvent.fill(source, "## Keep this draft");
    const save = screen.getByRole("button", { name: "Save", exact: true });
    await expect.element(save).toBeEnabled();
    for (const snapshot of [null, { ...project, workspaceRoot: "E:/Reports" }]) {
      current.mockReturnValue(snapshot);
      await screen.rerender(<ProjectInstructionsPage projectRef={{ ...ref }} />);
      await expect.element(save).toBeDisabled();
      await expect.element(source).toHaveValue("## Keep this draft");
      await expect.element(screen.getByText("D:/Reports/AGENT.md")).toBeVisible();
    }
    current.mockReturnValue(project);
    await screen.rerender(<ProjectInstructionsPage projectRef={{ ...ref }} />);
    await expect.element(save).toBeEnabled();
    expect(files.saveInstructions).not.toHaveBeenCalled();
  });
  it("keeps document edits disabled when the environment is read only", async () => {
    const ref = setup(false, false);
    await using screen = await render(
      <InstructionsDocument projectRef={ref} cwd={"D:\\Work\\Same"} />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Edit Markdown", exact: true }))
      .toBeDisabled();
    await expect.element(screen.getByRole("status")).toHaveTextContent("Read only");
    expect(files.saveInstructions).not.toHaveBeenCalled();
  });
});
