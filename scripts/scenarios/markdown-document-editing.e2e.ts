/// <reference lib="dom" />
import { expect } from "e2e";
import * as FileSystem from "effect/FileSystem";

import { runPromise, test, WEB } from "./t3.ts";

test(
  "Editing formatted Markdown saves the document and preserves unrelated blocks",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const original = [
      "---",
      "status: draft",
      "---",
      "",
      "# Release notes",
      "",
      "Review the changes before publishing.",
      "",
      "## Checklist",
      "",
      "- [ ] Check links",
      "- [x] Update screenshots",
      "",
      "| Owner | Area |",
      "| --- | --- |",
      "| Design | Layout |",
      "",
    ].join("\n");
    const project = await t3.project("Handbook", { "notes.md": original });
    const thread = await t3.thread({
      project,
      title: "Edit notes",
      messages: ['See :codex-file-citation{path="notes.md"}'],
    });
    await t3.open(thread);
    await screen.getByRole("button", /^Agent See/).tap();
    await screen.getByRole("link", /^notes\.md/).tap();
    const editor = screen.getByRole("textbox", "notes.md");
    await expect(editor).toBeVisible();
    await screen.getByRole("heading", "Release notes").tap();
    await browser.keyboard.press("End");
    await browser.keyboard.type(" 2026");
    await screen.getByText("Review the changes before publishing.").tap();
    await browser.evaluate(() => {
      const paragraph = document.querySelector(".markdown-file-editor > p");
      if (!paragraph) throw new Error("Missing paragraph");
      window.getSelection()?.selectAllChildren(paragraph);
      return null;
    });
    await screen.getByRole("button", "Bold", { exact: true }).tap();
    const readNotes = () =>
      runPromise(FileSystem.FileSystem.use((fs) => fs.readFileString(`${project}/notes.md`)));
    const updated = original
      .replace("Release notes", "Release notes 2026")
      .replace(
        "Review the changes before publishing.",
        "**Review the changes before publishing.**",
      );
    await expect.poll(readNotes).toBe(updated);
    await app.screenshot("markdown-formatting");
    await browser.locator('.markdown-file-editor input[type="checkbox"]:not(:checked)').tap();
    await expect.poll(readNotes).toBe(updated.replace("[ ]", "[x]"));
    await browser.keyboard.press("ControlOrMeta+z");
    await expect.poll(readNotes).toBe(updated);
    await browser.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(readNotes).toBe(updated.replace("[ ]", "[x]"));
    await app.screenshot("markdown-document");
  },
);
