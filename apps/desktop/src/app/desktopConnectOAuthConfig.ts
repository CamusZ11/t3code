declare const __T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__: string | undefined;
declare const __T3CODE_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__: string | undefined;

const publishableKey =
  typeof __T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__ === "undefined"
    ? undefined
    : __T3CODE_BUILD_CLERK_PUBLISHABLE_KEY__;
const clientId =
  typeof __T3CODE_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__ === "undefined"
    ? undefined
    : __T3CODE_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__;

export const desktopConnectOAuthConfig = publishableKey && clientId ? { publishableKey, clientId } : null;

// Both Chromium location.href and WebFrameMain.url serialize the current frame's URL.
export const isDevelopmentConnectPage = (url: unknown): boolean =>
  typeof url === "string" && url.startsWith("t3code-dev://app/");
