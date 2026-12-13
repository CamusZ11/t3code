import type { EnvironmentId, ScopedProjectRef, SkillManagerRequest } from "@t3tools/contracts";
import { useState } from "react";
import { useGT } from "gt-react";
import { ArrowLeftIcon, BlocksIcon, Layers3Icon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useProject } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { SidebarInset } from "../ui/sidebar";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { SkillWorkspace, type SkillView } from "./SkillWorkspace";
import { useSkillRelay } from "./useSkillRelay";
import { deviceBinding, projectTarget, runSkillRequest } from "./skillDevice.logic";
import { DiscoveredSkills } from "./DiscoveredSkills";

export function SkillManagerPage({
  projectRef,
  initialEnvironmentId,
  onClose,
}: {
  readonly initialEnvironmentId?: EnvironmentId | undefined;
  readonly projectRef?: ScopedProjectRef | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [views] = useState(() => new Map<string, SkillView>());
  const project = useProject(projectRef ?? null);
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const environmentId =
    projectRef?.environmentId ?? initialEnvironmentId ?? primary ?? environments[0]?.environmentId;
  const environment = environments.find((item) => item.environmentId === environmentId);
  const bridge = window.desktopBridge?.skillManager;
  const relay = useSkillRelay();
  const binding = bridge ? deviceBinding(environment, relay) : null;
  const target = binding ? projectTarget(binding.target, projectRef, project) : null;
  const request = useStableCallback(async (input: SkillManagerRequest) => {
    if (
      !bridge ||
      !binding ||
      !target ||
      ("target" in input &&
        (input.target.environmentId !== target.environmentId ||
          input.target.bindingId !== target.bindingId)) ||
      (binding.offline &&
        input.kind !== "cached" &&
        !(input.kind === "inspect" && input.force && target.bindingId))
    ) {
      throw new Error("Skill device unavailable");
    }
    return runSkillRequest(bridge, binding, input);
  });
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron>
        <span className="text-muted-foreground">
          {projectRef ? <BlocksIcon className="size-4" /> : <Layers3Icon className="size-4" />}
        </span>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          {project ? project.title : gt`Skill center`}
        </h1>
        <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
          {!projectRef && environments.length > 0 && (
            <div className="max-w-64">
              <Select
                value={environmentId}
                onValueChange={(value) => {
                  if (value && value !== environmentId) {
                    void navigate({
                      to: "/skills",
                      search: { environmentId: value, projectId: undefined },
                      replace: true,
                    });
                  }
                }}
              >
                <SelectTrigger aria-label={gt`Device`} size="sm">
                  {environment?.label ?? gt`Select device`}
                </SelectTrigger>
                <SelectPopup>
                  {environments.map((item) => (
                    <SelectItem key={item.environmentId} value={item.environmentId}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          <Button size="sm" variant="ghost-muted" onClick={onClose}>
            <ArrowLeftIcon />
            {gt`Back to chat`}
          </Button>
        </div>
      </WorkspacePageHeader>
      {binding && target ? (
        <SkillWorkspace
          key={JSON.stringify(target)}
          views={views}
          bridge={request}
          offline={binding.offline}
          target={target}
          title={project?.title ?? gt`Skill center`}
        />
      ) : environmentId ? (
        <DiscoveredSkills
          environmentId={environmentId}
          projectRef={projectRef}
          reason={
            bridge
              ? gt`Connect this device before managing its skill library.`
              : gt`Open the Mac desktop app to manage the central skill library.`
          }
        />
      ) : (
        <p className="m-auto text-sm text-muted-foreground">{gt`Connect a device to view skills.`}</p>
      )}
    </SidebarInset>
  );
}
