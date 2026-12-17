// oxlint-disable effecttsgo/node-builtin-import -- Creates encrypted SQLite fixtures and exercises filesystem links.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createInfraCredentials, isCredentialPage } from "./InfraCredentials.ts";

let directory: string;
let db: NodeSqlite.DatabaseSync;
const key = NodeCrypto.randomBytes(32);
const secret = NodeCrypto.randomBytes(16).toString("hex");
const rows = [
  {
    id: "a",
    category: "cloudServer",
    extra: 4,
    attributes: { name: "Work", address: secret, password: secret, notes: secret },
  },
  { id: "b", category: "bankAccount", bankName: "Ignored", account: secret, notes: secret },
  {
    id: "c",
    category: "model",
    attributes: { endpoint: secret, apiKey: secret, sharedKey: secret },
  },
];
function seed(value: unknown) {
  const nonce = NodeCrypto.randomBytes(12);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, nonce);
  const data = Buffer.concat([
    nonce,
    cipher.update(JSON.stringify(value)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  db.prepare("UPDATE settings SET value=?").run("enc:v1:" + data.toString("hex"));
}
function snapshot() {
  return String(db.prepare("SELECT value FROM settings").get()?.value);
}
function readRows() {
  const data = Buffer.from(snapshot().slice(7), "hex");
  const cipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(
    Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString(),
  ) as unknown[];
}
beforeEach(() => {
  directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "infra-"));
  db = new NodeSqlite.DatabaseSync(NodePath.join(directory, "skills-manager.db"));
  db.exec(
    "CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);INSERT INTO settings VALUES('infrastructure_resources','')",
  );
  NodeFS.writeFileSync(NodePath.join(directory, ".secret.key"), key);
  seed(rows);
});
afterEach(() => {
  db.close();
  NodeFS.rmSync(directory, { recursive: true, force: true });
});
const opaque = (id: string) => NodeCrypto.createHash("sha256").update(id).digest("hex");
const approve = async () => true;
const trusted = () => true;
function setup() {
  const run = createInfraCredentials(directory);
  return {
    run,
    version: async () => {
      const result = await run({ action: "list" }, trusted, approve);
      if (
        !result.ok ||
        result.value === null ||
        typeof result.value === "string" ||
        typeof result.value.version !== "string"
      )
        throw Error();
      return result.value.version;
    },
  };
}
it("allows only the exact credential page in the main frame", () => {
  const url = "t3code-dev://app/#/credentials";
  expect(isCredentialPage(url, true)).toBe(true);
  expect(isCredentialPage(url, false)).toBe(false);
  for (const other of [
    url + "x",
    url + "?q",
    url.replace("app", "app.evil"),
    url.replace("t3code-dev", "https"),
    url.replace("/#", "/other#"),
  ])
    expect(isCredentialPage(other, true)).toBe(false);
});
it("redacts fields, reveals one value without confirmation and rechecks the caller", async () => {
  const { run, version } = setup();
  const v = await version();
  const confirm = vi.fn(approve);
  const summary = await run({ action: "list" }, trusted, confirm);
  expect(JSON.stringify(summary)).not.toContain(secret);
  expect(summary).toMatchObject({
    ok: true,
    value: {
      rows: [
        { publicFields: { serverType: "cloud", name: "Work" } },
        { publicFields: { bankName: "Ignored" } },
        { publicFields: {} },
      ],
    },
  });
  for (const id of ["a", "b", "c"])
    expect(
      JSON.stringify(
        await run({ action: "detail", input: { id: opaque(id), version: v } }, trusted, confirm),
      ),
    ).not.toContain(secret);
  expect(confirm).not.toHaveBeenCalled();
  const request = { action: "reveal", input: { id: opaque("a"), version: v, field: "password" } };
  expect(await run(request, trusted, confirm)).toEqual({ ok: true, value: secret });
  expect(confirm).not.toHaveBeenCalled();
  const focus = vi.fn(trusted).mockReturnValueOnce(true).mockReturnValue(false);
  expect(await run(request, focus, confirm)).toEqual({ ok: false, error: "denied" });
  expect(
    await run({ ...request, input: { ...request.input, field: "notes" } }, trusted, confirm),
  ).toEqual({ ok: false, error: "invalid" });
});
it("patches only selected values and preserves legacy attributes across CRUD", async () => {
  const { run, version } = setup();
  const before = snapshot();
  const save = {
    action: "save",
    input: {
      id: opaque("a"),
      version: await version(),
      category: "server",
      patch: { name: "New" },
    },
  };
  expect((await run(save, trusted, approve)).ok).toBe(true);
  expect(snapshot().slice(7, 31)).not.toBe(before.slice(7, 31));
  expect(readRows()).toEqual([
    { ...rows[0], attributes: { ...rows[0]?.attributes, name: "New" } },
    ...rows.slice(1),
  ]);
  expect(await run(save, trusted, approve)).toEqual({ ok: false, error: "conflict" });
  expect(
    (
      await run(
        {
          action: "save",
          input: { category: "sourceDocument", version: await version(), patch: { path: secret } },
        },
        trusted,
        approve,
      )
    ).ok,
  ).toBe(true);
  expect(readRows()).toHaveLength(4);
  expect(
    (
      await run(
        { action: "remove", input: { id: opaque("b"), version: await version() } },
        trusted,
        approve,
      )
    ).ok,
  ).toBe(true);
  expect(readRows()).toHaveLength(3);
});
it("refuses malformed writes, cancellation, stale confirmations and failed verification", async () => {
  const { run, version } = setup();
  const initial = snapshot();
  const input = { version: await version(), id: opaque("a") };
  expect(
    await run(
      { action: "save", input: { ...input, category: "server", patch: { unexpected: secret } } },
      trusted,
      approve,
    ),
  ).toEqual({ ok: false, error: "invalid" });
  expect(await run({ action: "remove", input }, trusted, async () => false)).toEqual({
    ok: false,
    error: "cancelled",
  });
  expect(snapshot()).toBe(initial);
  expect(
    await run({ action: "remove", input }, trusted, async () => {
      seed(rows);
      return true;
    }),
  ).toEqual({ ok: false, error: "conflict" });
  const updated = snapshot();
  db.exec(
    "CREATE TRIGGER corrupt AFTER UPDATE ON settings BEGIN UPDATE settings SET value='bad';END",
  );
  expect(
    await run(
      { action: "remove", input: { id: opaque("a"), version: await version() } },
      trusted,
      approve,
    ),
  ).toEqual({ ok: false, error: "unavailable" });
  expect(snapshot()).toBe(updated);
});
it("fails closed for corrupt, ambiguous or missing storage", async () => {
  const { run } = setup();
  const check = async () =>
    expect(await run({ action: "list" }, trusted, approve)).toEqual({
      ok: false,
      error: "unavailable",
    });
  seed([...rows, rows[0]]);
  await check();
  seed(rows);
  NodeFS.writeFileSync(NodePath.join(directory, ".secret.key"), NodeCrypto.randomBytes(32));
  await check();
  NodeFS.rmSync(NodePath.join(directory, ".secret.key"));
  await check();
  expect(NodeFS.existsSync(NodePath.join(directory, ".secret.key"))).toBe(false);
  const empty = NodePath.join(directory, "absent");
  expect(await createInfraCredentials(empty)({ action: "list" }, trusted, approve)).toEqual({
    ok: false,
    error: "unavailable",
  });
  expect(NodeFS.existsSync(empty)).toBe(false);
});
it("uses a relocated directory through its old path and rejects a linked key file", async () => {
  const relocated = NodePath.join(directory, ".t3", "personal-ai-infra");
  NodeFS.mkdirSync(relocated, { recursive: true });
  await NodeSqlite.backup(db, NodePath.join(relocated, "skills-manager.db"));
  const alias = NodePath.join(directory, "legacy-store");
  NodeFS.symlinkSync(relocated, alias, "junction");
  const run = createInfraCredentials(alias);
  const keyPath = NodePath.join(relocated, ".secret.key");
  NodeFS.writeFileSync(keyPath, key);
  expect(await run({ action: "list" }, trusted, approve)).toMatchObject({ ok: true });

  const unrelatedAlias = NodePath.join(directory, "unrelated-store");
  NodeFS.symlinkSync(directory, unrelatedAlias, "junction");
  expect(
    await createInfraCredentials(unrelatedAlias)({ action: "list" }, trusted, approve),
  ).toEqual({
    ok: false,
    error: "unavailable",
  });

  if (Context.get(Context.empty(), HostProcess.Platform) === "win32") return;
  const keyFile = NodePath.join(relocated, "actual-key");
  NodeFS.renameSync(keyPath, keyFile);
  NodeFS.symlinkSync(keyFile, keyPath);
  expect(await run({ action: "list" }, trusted, approve)).toEqual({
    ok: false,
    error: "unavailable",
  });
});
it("keeps flat records readable by legacy and nested readers without discarding unknown values", async () => {
  const { run, version } = setup();
  const input = {
    version: await version(),
    id: opaque("b"),
    category: "bankAccount",
    patch: { account: "", password: secret },
  };
  const prompt = vi.fn(approve);
  expect((await run({ action: "save", input }, trusted, prompt)).ok).toBe(true);
  expect(prompt).toHaveBeenCalledWith(
    expect.objectContaining({ cleared: ["account"], creating: false }),
  );
  expect(readRows()[1]).toEqual({
    ...rows[1],
    account: "",
    password: secret,
    attributes: { account: "", password: secret, notes: secret, bankName: "Ignored" },
  });
});
it("replaces and clears both legacy copies across consecutive saves", async () => {
  const { run, version } = setup();
  const extra = { nested: [1, 2] };
  const original = { ...rows[1], extra, password: secret };
  seed([original, rows[0]]);
  const replacement = NodeCrypto.randomBytes(16).toString("hex");
  for (const password of [secret, replacement, ""]) {
    const input = {
      version: await version(),
      id: opaque("b"),
      category: "bankAccount",
      patch: password === secret ? { bankName: "New" } : { password },
    };
    expect((await run({ action: "save", input }, trusted, approve)).ok).toBe(true);
    expect(readRows()).toEqual([
      {
        ...original,
        password,
        bankName: "New",
        attributes: { bankName: "New", account: secret, notes: secret, password },
      },
      rows[0],
    ]);
  }
});
it("does not accept a type-only record or hold a database lock across a native prompt", async () => {
  const { run, version } = setup();
  const v = await version();
  const request = { action: "remove", input: { id: opaque("a"), version: v } };
  expect(
    await run(
      { action: "save", input: { version: v, category: "server", patch: { serverType: "cloud" } } },
      trusted,
      approve,
    ),
  ).toEqual({ ok: false, error: "invalid" });
  expect(
    await run(request, trusted, async () => {
      expect(await run(request, trusted, approve)).toEqual({ ok: false, error: "busy" });
      seed(rows);
      return true;
    }),
  ).toEqual({ ok: false, error: "conflict" });
  expect(
    await run(
      { ...request, input: { ...request.input, version: await version() } },
      trusted,
      async () => {
        throw Error(secret);
      },
    ),
  ).toEqual({ ok: false, error: "unavailable" });
});
it("exposes only safe labels across all supported categories and rejects malformed ciphertext", async () => {
  const { run } = setup();
  seed([
    ...rows,
    {
      id: "d",
      category: "businessFeishu",
      attributes: { appSecret: secret, account: secret, appId: secret },
    },
    {
      id: "e",
      category: "domain",
      attributes: { domainName: "https://example.org/?token=" + secret },
    },
    { id: "f", category: "filing", attributes: { filingName: "Filing", filingDetails: secret } },
    { id: "g", category: "sourceDocument", attributes: { path: secret } },
    { id: "h", category: "businessEntity", attributes: { registrationCode: secret } },
    {
      id: "i",
      category: "recoveryCode",
      attributes: {
        name: "GitHub",
        account: secret,
        recoveryCodes: secret,
        recordedOn: "2026-11-15",
      },
    },
  ]);
  const result = await run({ action: "list" }, trusted, approve);
  expect(result).toMatchObject({
    ok: true,
    value: {
      rows: expect.arrayContaining([
        expect.objectContaining({ category: "feishuApp", label: "business" }),
        expect.objectContaining({ category: "domain", label: "" }),
        expect.objectContaining({ category: "recoveryCode", label: "GitHub" }),
      ]),
    },
  });
  expect(JSON.stringify(result)).not.toContain(secret);
  const value = snapshot();
  for (const invalid of [
    JSON.stringify(rows),
    value + "gg",
    value.slice(0, -2),
    value.replace("enc:v1", "enc:v2"),
  ]) {
    db.prepare("UPDATE settings SET value=?").run(invalid);
    expect(await run({ action: "list" }, trusted, approve)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(snapshot()).toBe(invalid);
  }
});

it("copies exactly one stored value without returning it or confirming", async () => {
  const write = vi.fn<(value: string) => void>();
  const run = createInfraCredentials(directory, write);
  const version = await setup().version();
  const input = { version, id: opaque("b"), field: "account" };
  const copy = (target = input, focus = trusted) =>
    run({ action: "copy", input: target }, focus, confirm);
  const confirm = vi.fn(approve);
  const initial = snapshot();
  expect(await copy()).toEqual({ ok: true, value: null });
  expect(write).toHaveBeenCalledExactlyOnceWith(secret);
  expect(snapshot()).toBe(initial);
  expect(await copy({ ...input, field: "notes" })).toEqual({ ok: false, error: "invalid" });
  expect(await copy({ ...input, field: "toString" })).toEqual({ ok: false, error: "invalid" });
  expect(await copy({ ...input, id: opaque("a") })).toEqual({ ok: false, error: "invalid" });
  expect(
    await copy(input, vi.fn(trusted).mockReturnValueOnce(true).mockReturnValue(false)),
  ).toEqual({ ok: false, error: "denied" });
  expect(write).toHaveBeenCalledTimes(1);
  write.mockImplementationOnce(() => {
    throw Error(secret);
  });
  expect(await copy()).toEqual({ ok: false, error: "unavailable" });
  seed(rows);
  expect(await copy()).toEqual({ ok: false, error: "conflict" });
  expect(await run({ action: "reveal", input }, trusted, confirm)).toEqual({
    ok: false,
    error: "conflict",
  });
  expect(write).toHaveBeenCalledTimes(2);
  expect(confirm).not.toHaveBeenCalled();
});
