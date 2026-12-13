import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Project center keeps status, tags and next step across reloads",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("Operations");
    await t3.project("Documentation");
    await t3.project("Website");
    await t3.thread({ project, title: "Review totals", messages: ["Start"] });
    await browser.setViewport({ width: 1360, height: 900 });
    await t3.open("/project-center");
    const search = screen.getByRole("searchbox", "Search projects, threads or folders");
    await search.fill("Review totals");
    await screen.getByRole("button", "Project status: Planned").tap();
    await screen.getByRole("menuitem", "In progress").tap();
    await expect(screen.getByRole("button", "Project status: In progress")).toBeVisible();
    await screen.getByRole("button", "Operations").tap();
    await screen.getByRole("button", "Edit project").tap();
    await screen.getByRole("textbox", "New tag").fill("Finance");
    await screen.getByRole("textbox", "Next step").fill("Confirm adjustments");
    await screen.getByRole("button", "Save changes").tap();
    await expect(screen.getByText("Confirm adjustments")).toBeVisible();
    await browser.reload();
    await expect(screen.getByRole("button", "Project status: In progress")).toBeVisible();
    await app.screenshot("project-center");
    await screen.getByRole("button", "Board").tap();
    await expect(screen.getByRole("button", "Add project to In progress")).toBeVisible();
    await app.screenshot("board");
    await browser.setViewport({ width: 390, height: 844 });
    await search.fill("Finance");
    await screen.getByRole("button", "Operations").tap();
    await expect(screen.getByText("Confirm adjustments")).toBeVisible();
    await app.screenshot("narrow-details");
    await screen.getByRole("button", "Continue thread").tap();
    await expect(screen.getByRole("button", "Thread actions for Review totals")).toBeVisible();
  },
);
