import { DesktopConnectOAuthAccountSchema } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  createDesktopConnectOAuth,
  DesktopConnectOAuthError,
} from "../../app/DesktopConnectOAuth.ts";
import {
  desktopConnectOAuthConfig,
  isDevelopmentConnectPage,
} from "../../app/desktopConnectOAuthConfig.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as IpcChannels from "../channels.ts";

const isDesktopConnectOAuthError = Schema.is(DesktopConnectOAuthError);

export const installConnectOAuth = Effect.fn("desktop.ipc.installConnectOAuth")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (!environment.isDevelopment || !desktopConnectOAuthConfig) return;

  const shell = yield* ElectronShell.ElectronShell;
  const windows = yield* ElectronWindow.ElectronWindow;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const clock = yield* Clock.Clock;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  const oauth = createDesktopConnectOAuth({
    ...desktopConnectOAuthConfig,
    stateDir: environment.stateDir,
    platform: environment.platform,
    now: () => clock.currentTimeMillisUnsafe(),
    openExternal: async (url) => {
      if (!(await runPromise(shell.openExternal(url)))) {
        throw new DesktopConnectOAuthError({
          message: "Could not open the T3 Connect sign-in page in your browser.",
        });
      }
    },
  });
  const fromDevPage = <A>(
    channel: string,
    event: DesktopIpc.DesktopIpcInvokeEvent | undefined,
    operation: () => Promise<A>,
  ): Effect.Effect<A, DesktopIpc.DesktopIpcUntrustedSenderError | DesktopConnectOAuthError> => {
    const frame = event?.senderFrame;
    if (
      !(frame && typeof frame === "object" && "url" in frame && isDevelopmentConnectPage(frame.url))
    ) {
      return Effect.fail(new DesktopIpc.DesktopIpcUntrustedSenderError({ channel }));
    }
    return Effect.tryPromise({
      try: operation,
      catch: (cause) =>
        isDesktopConnectOAuthError(cause)
          ? cause
          : new DesktopConnectOAuthError({ message: "T3 Connect authorization failed.", cause }),
    });
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.GET_CONNECT_OAUTH_ACCOUNT_CHANNEL,
      payload: Schema.Void,
      result: Schema.NullOr(DesktopConnectOAuthAccountSchema),
      handler: (_, event) =>
        fromDevPage(IpcChannels.GET_CONNECT_OAUTH_ACCOUNT_CHANNEL, event, () => oauth.getAccount()),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.SIGN_IN_CONNECT_OAUTH_CHANNEL,
      payload: Schema.Void,
      result: DesktopConnectOAuthAccountSchema,
      handler: (_, event) =>
        fromDevPage(IpcChannels.SIGN_IN_CONNECT_OAUTH_CHANNEL, event, () => oauth.signIn()).pipe(
          Effect.tap(() =>
            windows.main.pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.void,
                  onSome: (window) => windows.reveal(window),
                }),
              ),
            ),
          ),
        ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.READ_CONNECT_OAUTH_TOKEN_CHANNEL,
      payload: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
      result: Schema.NullOr(Schema.String),
      handler: (accountId, event) =>
        fromDevPage(IpcChannels.READ_CONNECT_OAUTH_TOKEN_CHANNEL, event, () =>
          oauth.getAccessToken(accountId),
        ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: IpcChannels.SIGN_OUT_CONNECT_OAUTH_CHANNEL,
      payload: Schema.Void,
      result: Schema.Void,
      handler: (_, event) =>
        fromDevPage(IpcChannels.SIGN_OUT_CONNECT_OAUTH_CHANNEL, event, () => oauth.signOut()),
    }),
  );
});
