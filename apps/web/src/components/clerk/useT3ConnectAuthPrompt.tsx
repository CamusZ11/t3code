import { useClerk } from "@clerk/react";

import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react";

import { isDevDesktopAuthAvailable, signInDevDesktop } from "../../cloud/devDesktopAuth";
import { m } from "../../i18n/messages";
import { toastManager } from "../ui/toast";
import { isElectron } from "../../env";
import { resolveClerkSignInProps } from "./authRedirect";
import { retryClerkLoad } from "./clerkLoadFailure";

export function reportDesktopAuthError(cause: unknown) {
  toastManager.add({
    type: "error",
    title: m(msg("Authentication failed.")),
    description: thrownErrorMessage(cause, m),
  });
}

export function useT3ConnectAuthPrompt() {
  const clerk = useClerk();
  const openAuthPrompt = () => {
    if (isDevDesktopAuthAvailable()) {
      void signInDevDesktop().catch(reportDesktopAuthError);
      return;
    }
    if (clerk.status === "error") {
      retryClerkLoad();
      return;
    }
    clerk.openSignIn(resolveClerkSignInProps(window.location.href, isElectron));
  };
  return { openAuthPrompt };
}
