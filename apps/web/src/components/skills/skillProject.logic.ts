import type { SkillManagerTarget } from "@t3tools/contracts";
import {
  normalizeProjectPathForComparison,
  stripSlashPrefixedWindowsDrive,
} from "@t3tools/shared/path";

function projectRoot(value: string, windows: boolean) {
  if (!windows) return normalizeProjectPathForComparison(value);
  const path = stripSlashPrefixedWindowsDrive(
    value
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2")
      .replaceAll("\\", "/"),
  )
    .replace(/^\/\/\?\/UNC\//i, "//")
    .replace(/^\/\/\?\/(?=[a-z]:\/)/i, "")
    .replace(/^\/\//, "\\\\")
    .replace(/\/+/g, "/");
  return normalizeProjectPathForComparison(path);
}

export function matchingSkillProjects<
  T extends { environmentId: string; id: string; workspaceRoot: string },
>(projects: readonly T[], target: SkillManagerTarget, folder: string | undefined) {
  if (!folder) return [];
  const windows = target.platform === "windows";
  const root = projectRoot(folder, windows);
  const matches = new Map<string, T>();
  for (const project of projects) {
    if (
      project.environmentId !== target.environmentId ||
      (target.projectId && project.id !== target.projectId)
    )
      continue;
    if (projectRoot(project.workspaceRoot, windows) === root) matches.set(project.id, project);
  }
  return [...matches.values()];
}
