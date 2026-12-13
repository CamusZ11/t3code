// @effect-diagnostics nodeBuiltinImport:off globalDate:off - macOS Keychain adapter with date-only HTTP requests outside the Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { FlowCalendarTodo, type FlowCalendarBridge } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

async function readSession() {
  const marker = NodePath.join(
    NodeOS.homedir(),
    "Library/Application Support/com.camus.flowcontext/auth-state.json",
  );
  try {
    const state: unknown = JSON.parse(await NodeFSP.readFile(marker, "utf8"));
    if (
      !state ||
      typeof state !== "object" ||
      Array.isArray(state) ||
      ("device-token-clear-pending" in state && state["device-token-clear-pending"] !== false)
    )
      return null;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) return null;
  }
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
    "/usr/bin/security",
    [
      "find-generic-password",
      "-s",
      "com.camus.flowcontext.auth.v2",
      "-a",
      "flowcontext:flowcontext.device-token",
      "-w",
    ],
    { timeout: 15000, maxBuffer: 4096 },
  );
  const token = stdout.trim();
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

const decodeWeekDay = Schema.decodeUnknownSync(Schema.Array(FlowCalendarTodo));
const decodeTodo = Schema.decodeUnknownSync(FlowCalendarTodo);
const endpoint = "https://flowcontext.zkabi.cn/v1/todos";

export function createFlowCalendar(
  login: () => Promise<string | null> = readSession,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): FlowCalendarBridge {
  let account = "";
  let session = "";
  return async (input) => {
    const token = await login().catch(() => null);
    if (!token) {
      account = "";
      return { status: "auth" };
    }
    const digest = NodeCrypto.createHash("sha256").update(token).digest("hex");
    if (digest !== account) {
      account = digest;
      session = NodeCrypto.randomUUID();
    }
    const current = session;
    const headers = { Authorization: "Bearer " + token, Accept: "application/json" };
    const options = { headers, redirect: "error", signal: AbortSignal.timeout(12000) } as const;
    try {
      if (input.kind === "week") {
        const responses = await Promise.all(
          Array.from({ length: 7 }, async (_, index) => {
            const date = new Date(Date.parse(input.monday + "T00:00:00Z") + index * 86400000)
              .toISOString()
              .slice(0, 10);
            const response = await request(endpoint + "?date=" + date, {
              ...options,
              method: "GET",
            });
            if (response.status === 401 || response.status === 403) return null;
            if (!response.ok) throw new Error("Calendar unavailable");
            const rows = decodeWeekDay(await response.json());
            if (rows.some((t) => t.plannedDate !== date))
              throw new Error("Unexpected calendar date");
            return rows;
          }),
        );
        if (responses.includes(null) || current !== session || account !== digest)
          return { status: "auth" };
        return { status: "ok", session: current, todos: responses.flatMap((rows) => rows ?? []) };
      }
      if (current !== input.session) return { status: "auth" };
      const response = await request(
        input.kind === "create" ? endpoint : endpoint + "/" + input.id,
        {
          ...options,
          headers: { ...headers, "Content-Type": "application/json" },
          method: input.kind === "create" ? "POST" : "PATCH",
          body: JSON.stringify(input.kind === "create" ? input.fields : input.patch),
        },
      );
      if (response.status === 401 || response.status === 403) return { status: "auth" };
      if (!response.ok) return { status: response.status >= 500 ? "uncertain" : "invalid" };
      const item = decodeTodo(await response.json());
      if (input.kind === "update" && item.id !== input.id) return { status: "uncertain" };
      return { status: "ok", session: current, todos: [item] };
    } catch {
      return { status: input.kind === "week" ? "error" : "uncertain" };
    }
  };
}
