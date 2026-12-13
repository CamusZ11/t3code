// @effect-diagnostics nodeBuiltinImport:off -- OAuth reads and writes a native profile file.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { createDesktopConnectOAuth } from "./DesktopConnectOAuth.ts";

const { fetchToken } = vi.hoisted(() => ({ fetchToken: vi.fn<typeof fetch>() }));
vi.mock("electron", () => ({
  net: { fetch: fetchToken },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString("utf8"),
  },
}));

it("refreshes cached credentials against the supplied clock", async () => {
  const stateDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-connect-oauth-"));
  const issuer = "https://clerk.example.test";
  const publishableKey = `pk_test_${Buffer.from("clerk.example.test$").toString("base64")}`;
  const account = { accountId: "test-account", displayName: "Test Account" };
  const file = NodePath.join(stateDir, "desktop-connect-oauth.enc");
  let now = 10_000;
  fetchToken
    .mockReset()
    .mockResolvedValue(Response.json({ access_token: "updated-access", expires_in: 120 }));
  try {
    await NodeFSP.writeFile(
      file,
      JSON.stringify({
        issuer,
        clientId: "test-client",
        account,
        accessToken: "initial-access",
        refreshToken: "initial-refresh",
        expiresAt: 100_000,
      }),
    );
    const oauth = createDesktopConnectOAuth({
      stateDir,
      platform: "darwin",
      clientId: "test-client",
      publishableKey,
      now: () => now,
      openExternal: () => Promise.reject(new Error("Unexpected browser launch")),
    });

    await expect(oauth.getAccount()).resolves.toEqual(account);
    await expect(oauth.getAccessToken(account.accountId)).resolves.toBe("initial-access");
    expect(fetchToken).not.toHaveBeenCalled();

    now = 40_000;
    await expect(oauth.getAccessToken(account.accountId)).resolves.toBe("updated-access");
    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await NodeFSP.readFile(file, "utf8"))).toMatchObject({
      expiresAt: 160_000,
      refreshToken: "initial-refresh",
    });

    await oauth.signOut();
    await expect(oauth.getAccount()).resolves.toBeNull();
  } finally {
    await NodeFSP.rm(stateDir, { recursive: true, force: true });
  }
});
