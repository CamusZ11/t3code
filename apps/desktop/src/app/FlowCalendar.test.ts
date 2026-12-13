import { expect, it, vi } from "vite-plus/test";
import { createFlowCalendar } from "./FlowCalendar.ts";
import { FlowCalendarRequest } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const id = "ab576bc4-cc28-4483-83b7-3b6b1142daae";
const item = {
  id,
  plannedDate: "2026-12-12",
  plannedTime: "09:00",
  plannedEndTime: null,
  category: null,
  title: "Plan",
  isCompleted: false,
};
const read = { kind: "week", monday: "2026-12-07" } as const;

it("reads a single week, strips unrelated fields and restricts updates to the same login", async () => {
  const fetcher = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.redirect).toBe("error");
    if (options.method === "PATCH") return Response.json({ ...item, isCompleted: true });
    if (options.method === "POST") return Response.json(item);
    return Response.json(url.endsWith(item.plannedDate) ? [{ ...item, ignored: "private" }] : []);
  });
  let session = "session-a";
  const run = createFlowCalendar(async () => session, fetcher);
  const result = await run(read);
  if (result.status !== "ok") throw new Error("read failed");
  expect(result.todos).toEqual([item]);
  expect(fetcher.mock.calls.map(([url]) => url.split("=")[1])).toEqual([
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
    "2026-12-12",
    "2026-12-13",
  ]);
  const update = {
    kind: "update",
    session: result.session,
    id,
    patch: { isCompleted: true },
  } as const;
  await run(update);
  expect(fetcher).toHaveBeenLastCalledWith(
    "https://flowcontext.zkabi.cn/v1/todos/" + id,
    expect.objectContaining({ method: "PATCH", body: '{"isCompleted":true}' }),
  );
  const { id: _, ...fields } = item;
  await run({ kind: "create", session: result.session, fields });
  expect(fetcher).toHaveBeenLastCalledWith(
    "https://flowcontext.zkabi.cn/v1/todos",
    expect.objectContaining({ method: "POST", body: JSON.stringify(fields) }),
  );
  session = "session-b";
  expect((await run(update)).status).toBe("auth");
  expect(fetcher).toHaveBeenCalledTimes(9);
});
it("rejects invalid dates, paths and unsupported operations", async () => {
  const valid = Schema.is(FlowCalendarRequest);
  expect(valid({ ...read, monday: "2026-02-30" })).toBe(false);
  expect(valid({ kind: "update", session: "x", id: "../unrelated", patch: { title: "a" } })).toBe(
    false,
  );
  expect(valid({ kind: "delete", id })).toBe(false);
});
it("never reports a failed day as an empty week or passes through response details", async () => {
  const run = createFlowCalendar(
    async () => "session",
    async (url) =>
      url.endsWith("12") ? new Response("private", { status: 500 }) : Response.json([]),
  );
  expect(await run(read)).toEqual({ status: "error" });
});
