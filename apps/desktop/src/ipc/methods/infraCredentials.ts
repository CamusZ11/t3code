import { msg } from "gt-i18n";
import { m } from "../../i18n/messages.ts";
import * as Effect from "effect/Effect";
import * as Electron from "electron";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import {
  createInfraCredentials,
  isCredentialPage,
  type InfraPrompt,
} from "../../app/InfraCredentials.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { INFRA_CREDENTIALS_CHANNEL } from "../channels.ts";

const labels: Record<string, string> = {
  server: msg("Servers"),
  feishuApp: msg("Applications"),
  model: msg("Models"),
  bankAccount: msg("Bank accounts"),
  domain: msg("Domains"),
  businessEntity: msg("Business entities"),
  filing: msg("Filings"),
  recoveryCode: msg("Recovery codes"),
  sourceDocument: msg("Source documents"),
  name: msg("Name"),
  serverType: msg("Server type"),
  address: msg("Address"),
  system: msg("Operating system"),
  loginUser: msg("Username"),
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
};
function promptOptions({
  action,
  category,
  ordinal,
  fields,
  cleared,
  creating,
}: InfraPrompt): Electron.MessageBoxOptions {
  const label = (key: string) => m(labels[key]!);
  const verb =
    action === "remove" ? m(msg("Delete")) : creating ? m(msg("Create")) : m(msg("Save changes"));
  const details = [
    fields
      .filter((f) => !cleared.includes(f))
      .map(label)
      .join(", "),
    cleared.length ? `${m(msg("Clear these fields"))} · ${cleared.map(label).join(", ")}` : "",
    action === "remove"
      ? m(msg("This permanently deletes the record and all of its credentials."))
      : m(msg("This updates the shared local encrypted store.")),
  ];
  return {
    type: "warning",
    buttons: [m(msg("Cancel")), verb],
    cancelId: 0,
    defaultId: 0,
    message: `${verb} · ${label(category)} #${ordinal}`,
    detail: details.filter(Boolean).join("\n"),
  };
}
export const installInfraCredentials = Effect.fn("desktop.ipc.installInfraCredentials")(
  function* () {
    const env = yield* DesktopEnvironment.DesktopEnvironment;
    if (env.platform !== "darwin" || !env.isDevelopment) return;
    const service = createInfraCredentials(
      env.path.join(env.homeDirectory, ".skills-manager"),
      (value) => Electron.clipboard.writeText(value),
    );
    const ipc = yield* DesktopIpc.DesktopIpc;
    // Schema diagnostics can include rejected input. The service validates untrusted payloads without echoing them.
    yield* ipc.handle({
      channel: INFRA_CREDENTIALS_CHANNEL,
      handler: (raw, event) =>
        Effect.promise(async () => {
          try {
            if (!event) return { ok: false, error: "denied" };
            const sender = Electron.webContents.fromId(event.sender.id);
            const frame = event.senderFrame;
            const owner = sender && Electron.BrowserWindow.fromWebContents(sender);
            if (!sender || !owner) return { ok: false, error: "denied" };
            let active = true;
            const invalidate = () => {
              active = false;
            };
            const trusted = () =>
              active &&
              !sender.isDestroyed() &&
              !owner.isDestroyed() &&
              owner.webContents === sender &&
              owner.isFocused() &&
              sender.isFocused() &&
              isCredentialPage(sender.mainFrame.url, sender.mainFrame === frame);
            return await service(raw, trusted, async (prompt) => {
              Electron.app.on("did-resign-active", invalidate);
              sender.on("did-start-navigation", invalidate);
              try {
                return (
                  (await Electron.dialog.showMessageBox(owner, promptOptions(prompt))).response ===
                  1
                );
              } finally {
                Electron.app.off("did-resign-active", invalidate);
                sender.off("did-start-navigation", invalidate);
              }
            });
          } catch {
            return { ok: false, error: "denied" };
          }
        }),
    });
  },
);
