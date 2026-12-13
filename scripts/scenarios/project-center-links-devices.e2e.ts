import { expect } from "e2e";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { makeState, test, WEB } from "./t3.ts";

test(
  "Project center links two machines explicitly and keeps each folder after unlink",
  WEB,
  async ({ t3, app, screen, browser }) => {
    await t3.project("Local folder");
    const remote = makeState(SECOND_HOME);
    const server = startSecondServer(app.baseUrl ?? "");
    try {
      const { host, token } = await server.ready;
      await remote.state.project("Other folder");
      await t3.open("/settings/connections");
      await screen.getByRole("button", "Add environment").tap();
      const dialog = screen.getByRole("dialog");
      await dialog.getByPlaceholder("backend.example.com").fill(host);
      await dialog.getByPlaceholder("PAIRCODE").fill(token);
      await dialog.getByRole("button", "Add environment").tap();
      await screen.getByRole("button", "List", { exact: true }).tap();
      await screen.getByRole("button", "More actions for Scenario").waitFor({ timeout: 60_000 });
      await app.open("/project-center");
      const local = screen.getByRole("button", "Local folder", { exact: true });
      const localCard = browser.locator("article").filter({ hasText: "Local folder" });
      const other = screen.getByRole("button", "Other folder", { exact: true });
      const confirm = screen
        .getByRole("alertdialog")
        .getByRole("button", "Confirm", { exact: true });
      await expect(other).toBeVisible();
      await local.tap();
      await dialog.getByRole("button", "Link folder").tap();
      await dialog.getByRole("button", /Other folder/).tap();
      await confirm.tap();
      await expect(dialog.getByRole("button", "Unlink folder")).toBeVisible();
      await app.screenshot("linked-folders");
      await browser.keyboard.press("Escape");
      await localCard.getByRole("button", "Project status: Planned", { exact: true }).tap();
      await screen.getByRole("menuitem", "Completed").tap();
      await expect(localCard.getByRole("button", "Project status: Completed")).toBeVisible();
      await browser.reload();
      await local.tap();
      await expect(dialog.getByRole("button", "Project status: Completed")).toBeVisible();
      await dialog.getByRole("button", "Unlink folder").tap();
      await confirm.tap();
      await expect(dialog.getByRole("button", "Unlink folder")).not.toBeVisible();
      await browser.keyboard.press("Escape");
      await expect(other).toBeVisible();
      await other.tap();
      await expect(dialog.getByRole("button", "Project status: Completed")).toBeVisible();
    } finally {
      await server.stop();
    }
  },
);
