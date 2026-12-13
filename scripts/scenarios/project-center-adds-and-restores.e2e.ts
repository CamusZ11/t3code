import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "A tagged folder can be added, found using a saved view, archived and restored",
  WEB,
  async ({ t3, screen, browser, app }) => {
    const root = await t3.project("Workspace", { "report/README.md": "" });
    await t3.open("/project-center");
    const dialog = screen.getByRole("dialog");
    const title = screen.getByRole("button", "Monthly report", { exact: true });
    const search = screen.getByRole("searchbox", "Search projects, threads or folders");
    await screen.getByRole("button", "Add project", { exact: true }).tap();
    await dialog.getByRole("textbox", "Project name").fill("Monthly report");
    await dialog.getByRole("textbox", "Project folder").fill(root + "/report");
    await dialog.getByRole("textbox", "New tag").fill("Monthly");
    await dialog.getByRole("button", "Add project", { exact: true }).tap();
    await expect(title).toBeVisible();
    await search.fill("Monthly");
    const scopedKey = await browser
      .locator("[data-project-center-card]")
      .getAttribute("data-project-center-card");
    if (!scopedKey) throw new Error("New project did not appear");
    t3.trackProject(scopedKey.slice(scopedKey.indexOf(":") + 1));
    await screen.getByRole("button", "Star project", { exact: true }).tap();
    await expect(screen.getByRole("button", "Unstar project")).toBeVisible();
    await screen.getByRole("button", "List", { exact: true }).tap();
    await screen.getByRole("button", "Save view").tap();
    await dialog.getByRole("textbox", "View name").fill("Monthly overview");
    await dialog.getByRole("button", "Save view").tap();
    await browser.reload();
    await screen.getByRole("button", "Monthly overview").tap();
    await expect(search).toHaveValue("Monthly");
    await app.screenshot("saved-list");
    await title.tap();
    await dialog.getByRole("button", "Archive project").tap();
    await screen.getByRole("alertdialog").getByRole("button", "Confirm", { exact: true }).tap();
    await expect(dialog.getByRole("button", "Restore project")).toBeVisible();
    await browser.keyboard.press("Escape");
    await screen.getByRole("button", /^Archived 1/).tap();
    await title.tap();
    await dialog.getByRole("button", "Restore project").tap();
    await expect(dialog.getByRole("button", "Archive project")).toBeVisible();
    await browser.keyboard.press("Escape");
    await screen.getByRole("button", /^Archived 0/).tap();
    await expect(title).toBeVisible();
  },
);
