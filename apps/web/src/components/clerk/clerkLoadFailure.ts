import { useClerk } from "@clerk/react";

import { isDevDesktopAuthAvailable, useDevDesktopAuth } from "../../cloud/devDesktopAuth";

export function useClerkLoadFailed() {
  const clerk = useClerk();
  const desktop = useDevDesktopAuth();
  return isDevDesktopAuthAvailable() ? desktop.restoreFailed : clerk.status === "error";
}

export function retryClerkLoad() {
  // Clerk caches its failed script load for the life of the page and never
  // retries, so a reload is the only recovery.
  window.location.reload();
}
