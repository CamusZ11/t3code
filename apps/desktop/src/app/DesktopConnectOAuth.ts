// @effect-diagnostics nodeBuiltinImport:off - Desktop OAuth owns a native loopback listener and an encrypted profile file.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { net, safeStorage } from "electron";
import * as Schema from "effect/Schema";
import {
  buildConnectAuthorizeRequestUrl,
  connectLoopbackRedirectUri,
  DEFAULT_HOSTED_APP_URL,
} from "@t3tools/shared/connectAuth";
import { clerkFrontendApiUrlFromPublishableKey } from "@t3tools/shared/relayAuth";

const port = 34338;
const redirectUri = connectLoopbackRedirectUri(port);
const Account = Schema.Struct({ accountId: Schema.NonEmptyString, displayName: Schema.String });
const Credential = Schema.Struct({
  issuer: Schema.String,
  clientId: Schema.String,
  account: Account,
  accessToken: Schema.NonEmptyString,
  refreshToken: Schema.NonEmptyString,
  expiresAt: Schema.Number,
});
const decodeCredential = Schema.decodeSync(Schema.fromJsonString(Credential));
export class DesktopConnectOAuthError extends Schema.TaggedError<
  DesktopConnectOAuthError,
  { readonly brand: unique symbol }
>()("DesktopConnectOAuthError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
const TokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  refresh_token: Schema.optional(Schema.NonEmptyString),
  expires_in: Schema.Number,
});
const UserInfo = Schema.Struct({
  sub: Schema.NonEmptyString,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  email: Schema.optional(Schema.NullOr(Schema.String)),
  preferred_username: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeTokenResponse = Schema.decodeUnknownSync(TokenResponse);
const decodeUserInfo = Schema.decodeUnknownSync(UserInfo);

async function receiveCode(openExternal: (url: string) => Promise<void>, signal: AbortSignal) {
  const verifier = NodeCrypto.randomBytes(32).toString("base64url");
  const state = NodeCrypto.randomBytes(32).toString("base64url");
  const authorizationUrl = buildConnectAuthorizeRequestUrl({
    hostedAppUrl: DEFAULT_HOSTED_APP_URL,
    loopbackPort: port,
    challenge: NodeCrypto.createHash("sha256").update(verifier).digest("base64url"),
    state,
  });
  const callback = Promise.withResolvers<string>();
  void callback.promise.catch(() => undefined);
  const server = NodeHttp.createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    if (request.method !== "GET" || request.headers.host !== `127.0.0.1:${port}`) {
      response.writeHead(400).end();
      return;
    }
    const url = new URL(request.url ?? "/", redirectUri);
    if (url.origin !== new URL(redirectUri).origin || url.pathname !== "/callback") {
      response.writeHead(404).end();
      return;
    }
    const states = url.searchParams.getAll("state");
    if (states.length !== 1 || states[0] !== state) {
      response.writeHead(400).end("This callback does not match your current sign-in.");
      return;
    }
    if (url.searchParams.has("error")) {
      response.writeHead(200).end("Sign-in was declined. You can return to T3 Code.");
      callback.reject(
        new DesktopConnectOAuthError({ message: "Browser authorization was declined." }),
      );
      return;
    }
    const codes = url.searchParams.getAll("code");
    if (codes.length !== 1 || !codes[0]) {
      response.writeHead(400).end();
      return;
    }
    response.writeHead(200).end("Return to T3 Code to finish connecting. You can close this tab.");
    callback.resolve(codes[0]);
  });
  const onAbort = () =>
    callback.reject(
      new DesktopConnectOAuthError({ message: "Browser sign-in expired or was cancelled." }),
    );
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      server.once("error", (cause) =>
        reject(
          new DesktopConnectOAuthError({
            message:
              "The T3 Connect sign-in port is unavailable. Close any other T3 Connect sign-in and try again.",
            cause,
          }),
        ),
      );
      server.listen(port, "127.0.0.1", resolve);
    });
    signal.throwIfAborted();
    await Promise.race([openExternal(authorizationUrl), callback.promise]);
    return { code: await callback.promise, verifier };
  } finally {
    signal.removeEventListener("abort", onAbort);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

type DesktopConnectOAuthOptions = {
  stateDir: string;
  platform: NodeJS.Platform;
  publishableKey: string;
  clientId: string;
  now: () => number;
  openExternal: (url: string) => Promise<void>;
};

export function createDesktopConnectOAuth(options: DesktopConnectOAuthOptions) {
  const issuer = clerkFrontendApiUrlFromPublishableKey(options.publishableKey);
  const file = NodePath.join(options.stateDir, "desktop-connect-oauth.enc");
  let pending: { abort: AbortController; result: Promise<typeof Account.Type> } | undefined;
  let mutation = Promise.resolve();
  // Serialize refresh-token rotation, logout and account replacement.
  function serialized<T>(action: () => Promise<T>): Promise<T> {
    const result = mutation.then(action);
    mutation = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function requireEncryption() {
    if (
      !safeStorage.isEncryptionAvailable() ||
      (options.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
    ) {
      throw new DesktopConnectOAuthError({
        message: "Secure desktop storage is unavailable. Unlock your system keychain and retry.",
      });
    }
  }

  async function read() {
    let bytes;
    try {
      bytes = await NodeFSP.readFile(file);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
    requireEncryption();
    const stored = decodeCredential(safeStorage.decryptString(bytes));
    return stored.issuer === issuer && stored.clientId === options.clientId ? stored : null;
  }

  async function store(credential: typeof Credential.Type) {
    requireEncryption();
    const bytes = safeStorage.encryptString(JSON.stringify(credential));
    await NodeFSP.mkdir(options.stateDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
    try {
      await NodeFSP.writeFile(tmp, bytes, { flag: "wx", mode: 0o600 });
      await NodeFSP.rename(tmp, file);
    } finally {
      await NodeFSP.rm(tmp, { force: true });
    }
  }

  async function exchange(params: Record<string, string>, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(15_000);
    const response = await net.fetch(`${issuer}/oauth/token`, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      body: new URLSearchParams({ client_id: options.clientId, ...params }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      const rejection: unknown = await response.json().catch(() => null);
      if (
        response.status === 400 &&
        params.grant_type === "refresh_token" &&
        rejection &&
        typeof rejection === "object" &&
        "error" in rejection &&
        rejection.error === "invalid_grant"
      )
        return null;
      throw new DesktopConnectOAuthError({
        message: `T3 Connect could not exchange the browser credential (${response.status}).`,
      });
    }
    return decodeTokenResponse(await response.json());
  }

  async function authorize(abort: AbortController) {
    requireEncryption();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(600_000)]);
    const { code, verifier } = await receiveCode(options.openExternal, signal);
    const token = await exchange(
      {
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      },
      signal,
    );
    if (!token?.refresh_token)
      throw new DesktopConnectOAuthError({ message: "T3 Connect did not grant offline access." });
    const refreshToken = token.refresh_token;
    const userResponse = await net.fetch(`${issuer}/oauth/userinfo`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (!userResponse.ok)
      throw new DesktopConnectOAuthError({
        message: "T3 Connect could not load the authorized account.",
      });
    const user = decodeUserInfo(await userResponse.json());
    const account = {
      accountId: user.sub,
      displayName: user.name || user.preferred_username || user.email || user.sub,
    };
    return serialized(async () => {
      signal.throwIfAborted();
      await store({
        issuer,
        clientId: options.clientId,
        account,
        accessToken: token.access_token,
        refreshToken,
        expiresAt: options.now() + token.expires_in * 1_000,
      });
      return account;
    });
  }

  return {
    getAccount: () => serialized(async () => (await read())?.account ?? null),
    signIn() {
      if (pending) return pending.result;
      const abort = new AbortController();
      const result = authorize(abort).finally(() => {
        if (pending?.abort === abort) pending = undefined;
      });
      pending = { abort, result };
      return result;
    },
    signOut() {
      pending?.abort.abort();
      return serialized(() => NodeFSP.rm(file, { force: true }));
    },
    getAccessToken(accountId: string) {
      return serialized(async () => {
        const current = await read();
        if (current?.account.accountId !== accountId || !current) return null;
        if (current.expiresAt > options.now() + 60_000) return current.accessToken;
        const token = await exchange({
          grant_type: "refresh_token",
          refresh_token: current.refreshToken,
        });
        if (!token) {
          await NodeFSP.rm(file, { force: true });
          return null;
        }
        await store({
          ...current,
          accessToken: token.access_token,
          refreshToken: token.refresh_token ?? current.refreshToken,
          expiresAt: options.now() + token.expires_in * 1_000,
        });
        return token.access_token;
      });
    },
  };
}
