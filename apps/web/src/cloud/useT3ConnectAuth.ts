import { useAuth } from "@clerk/react";

import { getDevDesktopToken, isDevDesktopAuthAvailable, useDevDesktopAuth } from "./devDesktopAuth";

export function useT3ConnectAuth(options?: Parameters<typeof useAuth>[0]) {
  const clerk = useAuth(options);
  const desktop = useDevDesktopAuth();
  if (!isDevDesktopAuthAvailable()) return clerk;

  return {
    isLoaded: desktop.isLoaded,
    isSignedIn: desktop.isLoaded ? desktop.userId !== null : undefined,
    userId: desktop.userId,
    getToken: () => getDevDesktopToken(desktop.userId),
  };
}
