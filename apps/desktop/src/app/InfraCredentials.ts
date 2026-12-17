// oxlint-disable effecttsgo/node-builtin-import -- Reads the existing desktop store's SQLite database and AES-GCM records.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";
import {
  INFRA_CREDENTIAL_FIELDS,
  INFRA_PUBLIC_FIELDS,
  type InfraCategory,
  type InfraList,
  type InfraResult,
} from "@t3tools/contracts";

export const isCredentialPage = (url: unknown, mainFrame: boolean) =>
  mainFrame && url === "t3code-dev://app/#/credentials";
const legacy = new Map<string, [InfraCategory, string, string]>([
  ["cloudServer", ["server", "serverType", "cloud"]],
  ["localServer", ["server", "serverType", "local"]],
  ["businessFeishu", ["feishuApp", "appType", "business"]],
  ["personalFeishu", ["feishuApp", "appType", "personal"]],
]);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;
const isCategory = (name: unknown): name is InfraCategory =>
  typeof name === "string" && Object.hasOwn(INFRA_CREDENTIAL_FIELDS, name);
const validType = (field: string, value: string) =>
  field === "serverType"
    ? ["local", "cloud"].includes(value)
    : field === "appType"
      ? ["business", "personal", "wechat", ""].includes(value)
      : true;
function publicValue(field: string, value: string) {
  if (
    !validType(field, value) ||
    value.length > 64 ||
    !/^([\p{L}\p{M}\p{N} ._()（）-]+)$/u.test(value) ||
    /\d{7}|[A-Za-z0-9_-]{24}|^(?:sk-|ghp_|AKIA|https?\.)/i.test(value)
  )
    return "";
  return value;
}
function parseRows(data: unknown) {
  if (!Array.isArray(data)) throw Error();
  const ids = new Set<string>();
  return data.map((raw: unknown) => {
    if (
      !isRecord(raw) ||
      typeof raw.id !== "string" ||
      !raw.id ||
      ids.has(raw.id) ||
      typeof raw.category !== "string"
    )
      throw Error();
    ids.add(raw.id);
    const old = legacy.get(raw.category);
    const category = old?.[0] ?? raw.category;
    if (!isCategory(category)) throw Error();
    const attrs = raw.attributes ?? raw;
    if (
      !isRecord(attrs) ||
      raw.attributes === null ||
      (raw.attributes !== undefined && Object.values(attrs).some((v) => typeof v !== "string"))
    )
      throw Error();
    const fields: readonly string[] = INFRA_CREDENTIAL_FIELDS[category];
    const values: Record<string, string> = {};
    const detail: Record<string, string> = {};
    for (const field of fields) {
      const value =
        old?.[1] === field && (field === "serverType" || attrs[field] === undefined)
          ? old[2]
          : attrs[field];
      if (value === undefined) continue;
      if (typeof value !== "string") throw Error();
      if (!value) continue;
      values[field] = value;
      if (INFRA_PUBLIC_FIELDS.some((f) => f === field) && publicValue(field, value))
        detail[field] = value;
    }
    const label =
      detail.name ??
      detail.bankName ??
      detail.filingName ??
      detail.domainName ??
      detail.appType ??
      "";
    // An older installation can use arbitrary identifiers. Keep them inside the process.
    const id = NodeCrypto.createHash("sha256").update(raw.id).digest("hex");
    return {
      raw,
      attrs,
      values,
      detail,
      old,
      summary: { id, category, label, filledFields: Object.keys(values), publicFields: detail },
    };
  });
}
const setting = "infrastructure_resources";
function read(db: NodeSqlite.DatabaseSync, key: Buffer) {
  const value = db.prepare("SELECT value FROM settings WHERE key=?").get(setting)?.value;
  if (
    typeof value !== "string" ||
    !value.startsWith("enc:v1:") ||
    value.length < 67 ||
    value.length % 2 !== 1 ||
    /[^a-fA-F0-9]/.test(value.slice(7))
  )
    throw Error();
  const data = Buffer.from(value.slice(7), "hex");
  const cipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(-16));
  const bytes = Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
  try {
    const rows = parseRows(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    const list = {
      version: NodeCrypto.createHash("sha256").update(value).digest("hex"),
      rows: rows.map((row) => row.summary),
    };
    return { rows, list, value };
  } finally {
    bytes.fill(0);
  }
}
function write(db: NodeSqlite.DatabaseSync, key: Buffer, records: unknown[]) {
  const nonce = NodeCrypto.randomBytes(12);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, nonce);
  const encrypted =
    "enc:v1:" +
    Buffer.concat([
      nonce,
      cipher.update(JSON.stringify(records)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("hex");
  if (db.prepare("UPDATE settings SET value=? WHERE key=?").run(encrypted, setting).changes !== 1)
    throw Error();
  const verified = read(db, key);
  if (verified.value !== encrypted) throw Error();
  return verified.list;
}
function withStore<T>(
  directory: string,
  writing: boolean,
  fn: (db: NodeSqlite.DatabaseSync, key: Buffer) => T,
) {
  const isAlias = NodeFS.lstatSync(directory).isSymbolicLink();
  const storeDirectory = isAlias ? NodeFS.realpathSync(directory) : directory;
  if (isAlias && !storeDirectory.endsWith(NodePath.join(NodePath.sep, ".t3", "personal-ai-infra")))
    throw Error();
  const path = NodePath.join(storeDirectory, "skills-manager.db");
  const keyPath = NodePath.join(storeDirectory, ".secret.key");
  if (
    !NodeFS.lstatSync(storeDirectory).isDirectory() ||
    !NodeFS.lstatSync(path).isFile() ||
    !NodeFS.lstatSync(keyPath).isFile()
  )
    throw Error();
  const key = NodeFS.readFileSync(keyPath);
  try {
    if (key.length !== 32) throw Error();
    const db = new NodeSqlite.DatabaseSync(
      writing ? `${NodeURL.pathToFileURL(path).href}?mode=rw` : path,
      {
        readOnly: !writing,
      },
    );
    try {
      if (writing) db.exec("BEGIN IMMEDIATE");
      const result = fn(db, key);
      if (writing) db.exec("COMMIT");
      return result;
    } finally {
      db.close();
    }
  } finally {
    key.fill(0);
  }
}
export type InfraPrompt = {
  action: "save" | "remove";
  category: InfraCategory;
  ordinal: number;
  fields: string[];
  cleared: string[];
  creating: boolean;
};
type Result = InfraResult<InfraList | Record<string, string> | string | null>;
const invalid = { ok: false, error: "invalid" } as const;
const conflict = { ok: false, error: "conflict" } as const;
const denied = { ok: false, error: "denied" } as const;
const only = (input: Record<string, unknown>, keys: string[]) =>
  Object.keys(input).every((key) => keys.includes(key));
export function createInfraCredentials(
  directory: string,
  writeClipboard?: (value: string) => void,
) {
  let busy = false;
  return async (
    raw: unknown,
    trusted: () => boolean,
    confirm: (prompt: InfraPrompt) => Promise<boolean>,
  ): Promise<Result> => {
    if (busy) return { ok: false, error: "busy" };
    busy = true;
    try {
      if (!trusted()) return denied;
      if (!isRecord(raw) || !only(raw, ["action", "input"])) return invalid;
      const { action, input } = raw;
      if (action === "list" && input === undefined)
        return { ok: true, value: withStore(directory, false, (db, key) => read(db, key).list) };
      if (
        !isRecord(input) ||
        typeof input.version !== "string" ||
        (action !== "save" &&
          action !== "remove" &&
          action !== "reveal" &&
          action !== "copy" &&
          action !== "detail")
      )
        return invalid;
      const { id, version, field, patch } = input;
      if (!(action === "save" && id === undefined) && typeof id !== "string") return invalid;
      if (
        !only(input, [
          "version",
          "id",
          ...(action === "save"
            ? ["category", "patch"]
            : action === "reveal" || action === "copy"
              ? ["field"]
              : []),
        ])
      )
        return invalid;
      if (action === "detail" || action === "reveal" || action === "copy")
        return withStore<Result>(directory, false, (db, key) => {
          const state = read(db, key);
          if (state.list.version !== version) return conflict;
          const current = state.rows.find((item) => item.summary.id === id);
          if (!current) return invalid;
          if (action === "detail") return { ok: true, value: current.detail };
          if (typeof field !== "string" || !Object.hasOwn(current.values, field)) return invalid;
          const value = current.values[field];
          if (!value || !trusted()) return denied;
          if (action === "reveal") return { ok: true, value };
          if (!writeClipboard) return denied;
          writeClipboard(value);
          return { ok: true, value: null };
        });
      const list = withStore(directory, false, (db, key) => read(db, key).list);
      if (list.version !== version) return conflict;
      const index = list.rows.findIndex((row) => row.id === id);
      const row = list.rows[index];
      if (id !== undefined && !row) return invalid;
      const category = row?.category ?? input.category;
      if (!isCategory(category)) return invalid;
      const fields: readonly string[] = INFRA_CREDENTIAL_FIELDS[category];
      const updates: Record<string, string> = {};
      if (action === "save") {
        if (input.category !== category || !isRecord(patch) || !Object.keys(patch).length)
          return invalid;
        for (const [name, value] of Object.entries(patch)) {
          if (
            !fields.includes(name) ||
            typeof value !== "string" ||
            value.length > 65536 ||
            !validType(name, value)
          )
            return invalid;
          updates[name] = value;
        }
        if (
          !row &&
          !Object.entries(updates).some(
            ([name, value]) => name !== "serverType" && name !== "appType" && value.trim(),
          )
        )
          return invalid;
      }
      const ordinal =
        list.rows
          .slice(0, index < 0 ? list.rows.length : index)
          .filter((r) => r.category === category).length + 1;
      if (
        !(await confirm({
          action,
          category,
          ordinal,
          creating: !row,
          cleared: Object.keys(updates).filter(
            (name) => row?.filledFields.includes(name) && !updates[name]?.trim(),
          ),
          fields: Object.keys(updates),
        }))
      )
        return { ok: false, error: "cancelled" };
      if (!trusted()) return denied;
      return withStore<Result>(directory, true, (db, key) => {
        const state = read(db, key);
        if (state.list.version !== version) return conflict;
        const current = state.rows[index];
        if (id !== undefined && current?.summary.id !== id) return conflict;
        const records = state.rows.map((item) => item.raw);
        if (action === "remove") records.splice(index, 1);
        else if (!current)
          records.push({ id: NodeCrypto.randomUUID(), category, attributes: updates });
        else {
          if (current.old && Object.hasOwn(updates, current.old[1])) {
            const alias = [...legacy].find(([, v]) => v[0] === category && v[2] === updates[v[1]]);
            if (!alias && category !== "feishuApp") return invalid;
            current.raw.category = alias?.[0] ?? category;
          }
          Object.assign(current.attrs, updates);
          if (current.raw.attributes !== undefined) {
            for (const [field, value] of Object.entries(updates)) {
              if (Object.hasOwn(current.raw, field)) current.raw[field] = value;
            }
          } else {
            current.raw.attributes = Object.fromEntries(
              Object.entries(current.raw).filter(
                ([name, value]) =>
                  name !== "id" && name !== "category" && typeof value === "string",
              ),
            );
          }
        }
        if (!trusted()) return denied;
        return { ok: true, value: write(db, key, records) };
      });
    } catch {
      return { ok: false, error: "unavailable" };
    } finally {
      busy = false;
    }
  };
}
