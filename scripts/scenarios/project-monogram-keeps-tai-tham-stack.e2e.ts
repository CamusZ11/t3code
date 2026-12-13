import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "An automatic project monogram keeps a Tai Tham stacked initial intact",
  WEB,
  async ({ t3, app, browser }) => {
    await t3.project("ᨠ᩠ᨠ Alpha");
    await t3.open();

    await browser.locator("[data-draft-project-trigger]").tap();
    const monogram = browser.locator(
      '[role="option"]:has-text("ᨠ᩠ᨠ Alpha") [data-slot="project-monogram"] text',
    );
    await monogram.waitFor({ timeout: 120_000 });
    await app.screenshot("project-monogram");
    expect(await monogram.textContent()).toBe("ᨠ᩠ᨠA");
  },
);
