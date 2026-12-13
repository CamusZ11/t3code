import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

const MATCH_COUNT = 200_000;
const LAST_MATCH_OFFSET = 3 * (MATCH_COUNT - 1);

const paintedEndpoints = `(() => {
  const scope = document.querySelector("[data-find-proof]");
  if (!scope) throw new Error("The large text fixture is not mounted");
  const viewport = scope.getBoundingClientRect();
  let firstVisible = false;
  let lastRegistered = false;
  let lastVisible = false;
  for (const name of ["t3-thread-find", "t3-thread-find-active"]) {
    for (const range of CSS.highlights.get(name) ?? []) {
      if (range.startContainer !== scope.firstChild) continue;
      const isLast = range.startOffset === ${LAST_MATCH_OFFSET};
      if (range.startOffset !== 0 && !isLast) continue;
      const rect = range.getBoundingClientRect();
      const visible = rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom;
      if (isLast) {
        lastRegistered = true;
        lastVisible = visible;
      } else {
        firstVisible = visible;
      }
    }
  }
  return { firstVisible, lastRegistered, lastVisible };
})()`;

test("Find highlights a row with 200,000 matches", WEB, async ({ t3, app, screen, browser }) => {
  const project = await t3.project("find-proof");
  await t3.thread({ project, title: "Large row proof", messages: ["go"] });
  await t3.open();
  const thread = screen.getByRole("button", /^Large row proof,/);
  await expect(thread).toBeVisible({ timeout: 120_000 });
  await thread.tap();
  await expect(screen.getByText("first fixture turn complete", { exact: false })).toBeVisible();
  await browser.keyboard.press("ControlOrMeta+f");
  const find = screen.getByRole("searchbox", "Find in thread");
  await expect(find).toBeVisible();
  // A DOM fixture reaches the real highlight effect without a giant replay recording.
  await browser.evaluate(`(() => {
    const scope = [...document.querySelectorAll("[data-thread-find-text]")].find((element) =>
      element.textContent.includes("first fixture turn complete"),
    );
    if (!scope) throw new Error("The replayed response is not mounted");
    scope.setAttribute("data-find-proof", "");
    scope.textContent = "e x".repeat(${MATCH_COUNT});
    Object.assign(scope.style, { maxHeight: "180px", overflow: "auto" });
    return true;
  })()`);
  await find.fill("e");
  try {
    await expect
      .poll(() => browser.evaluate(paintedEndpoints))
      .toEqual({ firstVisible: true, lastRegistered: false, lastVisible: false });
    await browser.evaluate(`(() => {
      const scope = document.querySelector("[data-find-proof]");
      if (!scope) throw new Error("The large text fixture is not mounted");
      scope.scrollTop = scope.scrollHeight;
      scope.dispatchEvent(new Event("scroll", { bubbles: true }));
      return true;
    })()`);
    await expect
      .poll(() => browser.evaluate(paintedEndpoints))
      .toEqual({ firstVisible: false, lastRegistered: true, lastVisible: true });
  } finally {
    await app.screenshot("large-row-find");
  }
});
