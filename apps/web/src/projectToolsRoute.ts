import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";

export function projectToolsSearch(search: Record<string, unknown>) {
  const environmentId =
    typeof search.environmentId === "string" && search.environmentId.trim()
      ? EnvironmentId.make(search.environmentId)
      : undefined;
  const projectId =
    environmentId && typeof search.projectId === "string" && search.projectId.trim()
      ? ProjectId.make(search.projectId)
      : undefined;
  return { environmentId, projectId };
}

export function projectToolsRef(search: ReturnType<typeof projectToolsSearch>) {
  return search.environmentId && search.projectId
    ? scopeProjectRef(search.environmentId, search.projectId)
    : null;
}
