import { isAbsolutePath, isNetworkPath } from "./path.ts";

export const isLocalObsidianNotePath = (path: string): boolean =>
  path.toLowerCase().endsWith(".md") &&
  isAbsolutePath(path) &&
  !isNetworkPath(path) &&
  !path.includes("\0");

export function buildObsidianOpenUrl(path: string): string | null {
  return isLocalObsidianNotePath(path) ? `obsidian://open?path=${encodeURIComponent(path)}` : null;
}

export function isObsidianOpenUrl(url: URL): boolean {
  const path = url.searchParams.get("path");
  return (
    url.protocol === "obsidian:" &&
    url.host === "open" &&
    url.pathname === "" &&
    url.username === "" &&
    url.password === "" &&
    url.hash === "" &&
    url.searchParams.size === 1 &&
    path !== null &&
    isLocalObsidianNotePath(path)
  );
}
