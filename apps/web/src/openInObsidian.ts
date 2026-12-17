import { buildObsidianOpenUrl, isLocalObsidianNotePath } from "@t3tools/shared/obsidian";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import { msg } from "gt-react";

import { toastManager } from "./components/ui/toast";
import { browserClientOs } from "./connection/clientMetadata";
import { m } from "./i18n/messages";
import { ensureLocalApi } from "./localApi";

export const openInObsidianLabel = msg("Open in Obsidian");

export function canOpenObsidianPath(path: string): boolean {
  if (!isLocalObsidianNotePath(path)) return false;
  const windows = window.desktopBridge
    ? window.desktopBridge.getClientPlatform() === "win32"
    : browserClientOs(navigator) === "Windows";
  return windows === isWindowsAbsolutePath(path);
}

export async function openInObsidian(path: string | (() => Promise<string>)): Promise<void> {
  try {
    const absolutePath = typeof path === "string" ? path : await path();
    const url = canOpenObsidianPath(absolutePath) ? buildObsidianOpenUrl(absolutePath) : null;
    if (url !== null) {
      if (window.desktopBridge) await ensureLocalApi().shell.openExternal(url);
      else window.location.assign(url);
      return;
    }
  } catch {
    // The OS can reject the request if Obsidian's protocol handler is unavailable.
  }
  toastManager.add({ type: "error", title: m(msg("Could not open file in Obsidian")) });
}
