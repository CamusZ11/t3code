import type { FlowCalendarBridge, FlowCalendarTodo } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { FlowWeek } from "./FlowCalendarPage";
import { offset } from "./calendar.logic";

it("places seven columns inline, edits an open-ended item without changing its times and saves a new slot", async () => {
  await page.viewport(1140, 850);
  let saved: unknown;
  let items: readonly FlowCalendarTodo[] = [];
  const bridge: FlowCalendarBridge = async (request) => {
    if (request.kind === "week") {
      if (!items.length)
        items = [
          {
            id: "original",
            title: "Review",
            plannedDate: offset(request.monday, 1),
            plannedTime: "10:00",
            plannedEndTime: null,
            category: "work",
            isCompleted: false,
          },
        ];
      return { status: "ok", session: "local", todos: items };
    }
    saved = request;
    const item =
      request.kind === "create"
        ? { ...request.fields, id: "added" }
        : { ...items[0]!, ...request.patch };
    items = [...items.filter((t) => t.id !== item.id), item];
    return { status: "ok", session: "local", todos: [item] };
  };
  await using screen = await render(
    <div className="flex h-[800px] flex-col">
      <FlowWeek bridge={bridge} />
    </div>,
  );
  const review = screen.getByRole("button", { name: /Review/ });
  await expect.element(review).toBeVisible();
  expect(screen.container.querySelectorAll("[data-day]")).toHaveLength(7);
  await userEvent.click(review);
  expect(screen.container.querySelector("dialog")).toBeNull();
  const composing = new KeyboardEvent("keydown", {
    key: "Enter",
    isComposing: true,
    cancelable: true,
    bubbles: true,
  });
  screen.getByRole("textbox", { name: "Task name" }).element().dispatchEvent(composing);
  expect(composing.defaultPrevented).toBe(true);
  await userEvent.click(screen.getByRole("checkbox", { name: "Completed" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expect.element(screen.getByRole("button", { name: /Review.*Completed/ })).toBeVisible();
  expect(saved).toEqual({
    kind: "update",
    session: "local",
    id: "original",
    patch: { isCompleted: true },
  });
  const add = screen.getByRole("button", { name: /New task \d/ }).first();
  await userEvent.click(add);
  await userEvent.fill(screen.getByRole("textbox", { name: "Task name" }), "Plan");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expect.element(screen.getByRole("button", { name: /Plan/ })).toBeVisible();
  expect(items).toHaveLength(2);
});
