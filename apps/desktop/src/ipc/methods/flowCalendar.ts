import { FlowCalendarRequest, FlowCalendarResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { createFlowCalendar } from "../../app/FlowCalendar.ts";
import { isDevelopmentConnectPage } from "../../app/desktopConnectOAuthConfig.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { FLOW_CALENDAR_CHANNEL } from "../channels.ts";

export const installFlowCalendar = Effect.fn("desktop.ipc.installFlowCalendar")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin" || !environment.isDevelopment) return;
  const service = createFlowCalendar();
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: FLOW_CALENDAR_CHANNEL,
      payload: FlowCalendarRequest,
      result: FlowCalendarResult,
      handler: (input, event) => {
        const frame = event?.senderFrame;
        if (
          !frame ||
          typeof frame !== "object" ||
          !("url" in frame) ||
          !isDevelopmentConnectPage(frame.url)
        ) {
          return Effect.fail(
            new DesktopIpc.DesktopIpcUntrustedSenderError({ channel: FLOW_CALENDAR_CHANNEL }),
          );
        }
        return Effect.promise(() => service(input));
      },
    }),
  );
});
