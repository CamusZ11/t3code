/// <reference lib="dom" />
import { ThreadId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type Observed = { removedTerminals: string[] };

test(
  "A panel terminal closed by another client while it loads leaves the panel",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.emulateMedia({ colorScheme: "dark" });
    const cwd = await t3.project("demo");
    const thread = await t3.thread({
      project: cwd,
      title: "Loading terminal",
      messages: ["first"],
    });
    const threadId = ThreadId.make(thread.threadId);

    await browser.addInitScript((targetThreadId) => {
      const observed = window as unknown as Observed;
      observed.removedTerminals = [];
      const sockets = new WeakSet<WebSocket>();
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (!sockets.has(this)) {
          sockets.add(this);
          this.addEventListener("message", (event) => {
            if (typeof event.data !== "string") return;
            for (const frame of [JSON.parse(event.data)].flat()) {
              if (frame?._tag !== "Chunk") continue;
              for (const value of [frame.values].flat()) {
                if (value?.type === "remove" && value.threadId === targetThreadId) {
                  observed.removedTerminals.push(value.terminalId);
                }
              }
            }
          });
        }
        return send.call(this, data);
      };
    }, threadId);
    // The app loads the renderer once at startup; hold only the fetch the panel terminal makes.
    let holdRenderer = false;
    let rendererRequested = false;
    const rendererHeld = Promise.withResolvers<void>();
    await browser.route(/ghostty-vt[^/?]*\.wasm(?!\?url)/, async (route) => {
      if (holdRenderer) {
        rendererRequested = true;
        await rendererHeld.promise;
      }
      await route.continue();
    });

    await t3.open(thread);
    const togglePanel = screen.getByRole("button", "Toggle right panel");
    await togglePanel.waitFor();
    holdRenderer = true;
    const tab = screen.getByRole("button", "Close Terminal 1", { exact: true });
    try {
      await togglePanel.tap();
      await screen.getByRole("button", /^Terminal/).tap();
      await tab.waitFor();
      await expect.poll(() => rendererRequested).toBe(true);
      const terminalId = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          const terminal = yield* client.subscribeTerminalMetadata({}).pipe(
            Stream.flatMap((event) =>
              Stream.fromIterable(
                event.type === "snapshot"
                  ? event.terminals
                  : event.type === "upsert"
                    ? [event.terminal]
                    : [],
              ),
            ),
            Stream.filter((terminal) => terminal.threadId === threadId),
            Stream.runHead,
          );
          const { terminalId } = Option.getOrThrow(terminal);
          yield* client["terminal.close"]({ threadId, terminalId, deleteHistory: true });
          return terminalId;
        }).pipe(Effect.scoped),
      );
      await expect
        .poll(() => browser.evaluate(() => (window as unknown as Observed).removedTerminals))
        .toContain(terminalId);
    } finally {
      rendererHeld.resolve();
    }

    await app.screenshot("after-close-while-loading");
    await expect(tab).toBeHidden();
  },
);
