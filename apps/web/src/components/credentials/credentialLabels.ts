import { msg } from "gt-react";
import type { INFRA_CREDENTIAL_FIELDS, InfraCategory } from "@t3tools/contracts";

export const categories = {
  server: msg("Servers"),
  feishuApp: msg("Applications"),
  model: msg("Models"),
  bankAccount: msg("Bank accounts"),
  domain: msg("Domains"),
  businessEntity: msg("Business entities"),
  filing: msg("Filings"),
  recoveryCode: msg("Recovery codes"),
  sourceDocument: msg("Source documents"),
} satisfies Record<InfraCategory, string>;

export type CredentialField = (typeof INFRA_CREDENTIAL_FIELDS)[InfraCategory][number];

export const fields = {
  name: msg("Resource name"),
  serverType: msg("Server type"),
  address: msg("Address"),
  system: msg("Operating system"),
  loginUser: msg("Login user"),
  password: msg("Password"),
  appType: msg("App type"),
  account: msg("Account"),
  appId: msg("App ID"),
  appSecret: msg("App secret"),
  recordedOn: msg("Date recorded"),
  source: msg("Source"),
  endpoint: msg("Endpoint"),
  apiKey: msg("API key"),
  sharedKey: msg("Shared key"),
  purpose: msg("Purpose"),
  credentialLocation: msg("Credential location"),
  bankName: msg("Bank name"),
  domainName: msg("Domain name"),
  registrant: msg("Registrant"),
  registrar: msg("Registrar"),
  registeredOn: msg("Registration date"),
  expiresOn: msg("Expiration date"),
  registrationCode: msg("Registration code"),
  entityType: msg("Entity type"),
  establishedOn: msg("Date established"),
  licensedScope: msg("Business scope"),
  filingName: msg("Filing name"),
  filingDetails: msg("Filing details"),
  filingDate: msg("Filing date"),
  recoveryCodes: msg("Recovery codes"),
  path: msg("Path"),
} satisfies Record<CredentialField, string>;

export const appTypes = {
  business: msg("Business"),
  personal: msg("Personal"),
  wechat: msg("WeChat"),
};

export function getCredentialAppType(row: {
  label: string;
  publicFields?: Record<string, string>;
}) {
  return row.publicFields?.appType ?? (Object.hasOwn(appTypes, row.label) ? row.label : "");
}

export function getCredentialAppPlatform(appType: string) {
  return appType === "wechat" ? msg("WeChat") : msg("Feishu");
}
