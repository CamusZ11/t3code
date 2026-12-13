import { SkillManagerRequest, SkillManagerResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { createSkillManager, createSkillManagerRunner } from "../../app/SkillManager.ts";
import { isDevelopmentConnectPage } from "../../app/desktopConnectOAuthConfig.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SKILL_MANAGER_CHANNEL } from "../channels.ts";

export const installSkillManager = Effect.fn("desktop.ipc.installSkillManager")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin" || !environment.isDevelopment) return;
  const service = createSkillManager(
    createSkillManagerRunner(
      environment.stateDir,
      environment.path.join(environment.appDataDirectory, "T3 Code", "skill-deployments"),
    ),
    undefined,
    {
      directory: environment.path.join(environment.appDataDirectory, "T3 Code", "skill-cache"),
      stateDir: environment.stateDir,
    },
  );
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SKILL_MANAGER_CHANNEL,
      payload: SkillManagerRequest,
      result: SkillManagerResult,
      handler: (input, event) => {
        const frame = event?.senderFrame;
        if (
          !frame ||
          typeof frame !== "object" ||
          !("url" in frame) ||
          !isDevelopmentConnectPage(frame.url)
        )
          return Effect.fail(
            new DesktopIpc.DesktopIpcUntrustedSenderError({ channel: SKILL_MANAGER_CHANNEL }),
          );
        return Effect.promise(() => service(input));
      },
    }),
  );
});
