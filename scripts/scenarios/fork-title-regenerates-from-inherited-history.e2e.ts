import { ProviderInstanceId } from "@t3tools/contracts";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const TITLE_CLI = `
  const args = process.argv.slice(2);
  if (args.includes("--version")) {
    console.log("codex-cli 0.161.0");
    process.exit(0);
  }
  if (args.slice(-3).join(" ") === "mcp list --json") {
    console.log("[]");
    process.exit(0);
  }
  if (args[0] !== "exec") process.exit(1);
  process.stdin.setEncoding("utf8");
  let prompt = "";
  for await (const chunk of process.stdin) prompt += chunk;
  console.error(prompt.includes("first fixture turn complete") ? "Received inherited history" : "Missing inherited history");
  process.exit(1);
`;

test(
  "Regenerate title on a fresh fork reaches the title model with the inherited history",
  WEB,
  async ({ t3, app, screen }) => {
    const instanceId = ProviderInstanceId.make("codex");
    const { previous, directory } = await runPromise(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const client = yield* rpcClient(T3_HOME, app.baseUrl);
        const codex = (yield* client["server.getSettings"]({})).providerInstances[instanceId];
        if (!codex) throw new Error("The Codex fixture instance is missing");
        const directory = path.join(T3_HOME, "bin", "fork-title");
        const binaryPath = writeFakeCli({ directory, name: "codex", source: TITLE_CLI });
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId,
            instance: { driver: codex.driver, enabled: true, config: { binaryPath } },
          },
        });
        return { previous: codex, directory };
      }).pipe(Effect.scoped),
    );
    await using _provider = {
      [Symbol.asyncDispose]: () =>
        runPromise(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const client = yield* rpcClient(T3_HOME, app.baseUrl);
            yield* client["server.updateSettings"]({
              patch: {},
              providerInstanceMutation: { operation: "upsert", instanceId, instance: previous },
            });
            yield* fs.remove(directory, { recursive: true, force: true });
          }).pipe(Effect.scoped),
        ),
    };
    const project = await t3.project("demo");
    const thread = await t3.thread({ project, title: "Earlier work", messages: ["first"] });
    await t3.open(thread);

    await expect(screen.getByText("first fixture turn complete", { exact: false })).toBeVisible();
    await screen.getByRole("button", "Fork from this response").first().tap();
    const forkActions = screen.getByRole("button", "Thread actions for Earlier work fork");
    await expect(forkActions).toBeVisible();

    await forkActions.tap();
    await screen.getByRole("menuitem", "Regenerate title").tap();
    await expect(screen.getByText("Failed to regenerate thread title")).toBeVisible();
    await app.screenshot("regenerate-result");
    await expect(
      screen.getByText("Codex CLI command failed: Received inherited history"),
    ).toBeVisible();
  },
);
