import { useNavigate } from "@tanstack/react-router";
import { BlocksIcon, FilePenLineIcon, ChevronRightIcon } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { useGT } from "gt-react";

import type { SidebarProjectSnapshot, SidebarProjectGroupMember } from "~/sidebarProjectGrouping";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogDescription } from "../ui/dialog";

export function ProjectToolButtons({
  group,
  rowId,
  onNavigate,
}: {
  group: Pick<SidebarProjectSnapshot, "memberProjects" | "displayName">;
  rowId?: string;
  onNavigate?: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [selection, setSelection] = useState<"instructions" | "skills" | null>(null);
  const open = (kind: "instructions" | "skills", project: SidebarProjectGroupMember) => {
    setSelection(null);
    onNavigate?.();
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: kind === "instructions" ? "/project-instructions" : "/skills",
      search: { environmentId: project.environmentId, projectId: project.id },
    });
  };
  const choose = (event: MouseEvent, kind: "instructions" | "skills") => {
    event.preventDefault();
    event.stopPropagation();
    const project = group.memberProjects[0];
    if (group.memberProjects.length === 1 && project) open(kind, project);
    else setSelection(kind);
  };
  return (
    <>
      <SharedTooltipTrigger
        render={
          <Button
            data-sidebar-action-for={rowId}
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Edit instructions in ${{ project: group.displayName }}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => choose(event, "instructions")}
          />
        }
        label={gt`Edit AGENTS.md`}
      >
        <FilePenLineIcon aria-hidden />
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={
          <Button
            data-sidebar-action-for={rowId}
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Manage skills in ${{ project: group.displayName }}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => choose(event, "skills")}
          />
        }
        label={gt`Project skills`}
      >
        <BlocksIcon aria-hidden />
      </SharedTooltipTrigger>
      <Dialog
        open={selection !== null}
        onOpenChange={(open) => {
          if (!open) setSelection(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{gt`Choose a project location`}</DialogTitle>
            <DialogDescription>{group.displayName}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            {group.memberProjects.map((project) => (
              <Button
                key={JSON.stringify([project.environmentId, project.id])}
                size="multiline"
                variant="ghost"
                onClick={() => selection && open(selection, project)}
              >
                <span className="flex min-w-0 flex-1 flex-col items-start gap-1 py-1 text-left">
                  <span>{project.environmentLabel ?? project.environmentId}</span>
                  <span className="w-full truncate font-mono text-xs text-muted-foreground">
                    {project.workspaceRoot}
                  </span>
                </span>
                <ChevronRightIcon />
              </Button>
            ))}
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
