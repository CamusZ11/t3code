export const INFRA_CREDENTIAL_FIELDS = {
  server: ["name", "serverType", "address", "system", "loginUser", "password"],
  feishuApp: ["appType", "name", "account", "appId", "appSecret", "recordedOn", "source"],
  model: ["name", "endpoint", "apiKey", "sharedKey", "purpose", "credentialLocation"],
  bankAccount: ["bankName", "account", "password"],
  domain: ["domainName", "registrant", "registrar", "registeredOn", "expiresOn"],
  businessEntity: ["name", "registrationCode", "entityType", "establishedOn", "licensedScope"],
  filing: ["filingName", "filingDetails", "filingDate"],
  recoveryCode: ["name", "account", "recoveryCodes", "recordedOn"],
  sourceDocument: ["path"],
} as const;
export const INFRA_PUBLIC_FIELDS = [
  "name",
  "bankName",
  "filingName",
  "domainName",
  "appType",
  "serverType",
] as const;
export type InfraCategory = keyof typeof INFRA_CREDENTIAL_FIELDS;
export type InfraSummary = {
  id: string;
  category: InfraCategory;
  label: string;
  filledFields: string[];
  publicFields?: Record<string, string>;
};
export type InfraList = { version: string; rows: InfraSummary[] };
export type InfraTarget = { version: string; id: string };
export type InfraResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: "unavailable" | "invalid" | "cancelled" | "conflict" | "denied" | "busy" };
export interface InfraCredentialsBridge {
  list(): Promise<InfraResult<InfraList>>;
  detail(input: InfraTarget): Promise<InfraResult<Record<string, string>>>;
  reveal(input: InfraTarget & { field: string }): Promise<InfraResult<string>>;
  copy(input: InfraTarget & { field: string }): Promise<InfraResult<null>>;
  save(input: {
    version: string;
    id?: string;
    category: InfraCategory;
    patch: Record<string, string>;
  }): Promise<InfraResult<InfraList>>;
  remove(input: InfraTarget): Promise<InfraResult<InfraList>>;
}
// List and detail use the same public fields. Empty labels use a client-side ordinal.
// Reveal and copy must run synchronously in the activated button’s click handler.
// Legacy fields outside the category schema are preserved but unavailable for editing.
