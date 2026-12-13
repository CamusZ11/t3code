import { type EnvironmentId, type ScopedProjectRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { BlocksIcon, RefreshCwIcon } from "lucide-react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";

export function DiscoveredSkills({
  environmentId,
  projectRef,
  reason,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectRef: ScopedProjectRef | undefined;
  readonly reason: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.toolsList({
      environmentId,
      input: projectRef ? { projectId: projectRef.projectId } : {},
    }),
    useMessages(),
  );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-6">
      <div className="mb-5 flex items-center gap-3">
        <BlocksIcon className="size-5 text-muted-foreground" />
        <h2 className="flex-1 text-lg font-semibold">{gt`Discovered skills`}</h2>
        <Button size="sm" variant="outline" onClick={query.refresh} disabled={query.isPending}>
          <RefreshCwIcon />
          {gt`Refresh`}
        </Button>
      </div>
      <p className="mb-5 text-sm text-muted-foreground">{reason}</p>
      {query.error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {query.error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {query.data?.skills.map((skill) => (
          <article key={skill.name} className="rounded-xl border bg-card p-4">
            <h3 className="break-words text-sm font-semibold">{skill.name}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{skill.description}</p>
            <p className="mt-4 text-xs text-muted-foreground">
              {skill.enabled ? gt`Visible to agent` : gt`Disabled in this context`}
            </p>
          </article>
        ))}
      </div>
      {!query.isPending && query.data?.skills.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">{gt`No skills discovered in this context.`}</p>
      )}
    </div>
  );
}
