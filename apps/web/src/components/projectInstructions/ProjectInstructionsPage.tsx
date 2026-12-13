import { lazy, Suspense, useState } from "react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useBlocker } from "@tanstack/react-router";
import { requestConfirmDialog } from "~/confirmDialog";
import { AuthFilesystemWriteScope, type ScopedProjectRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CodeIcon,
  EyeIcon,
  FilePenLineIcon,
  PencilIcon,
  RefreshCwIcon,
} from "lucide-react";

import { useProject } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { SidebarInset } from "../ui/sidebar";
import { Button } from "../ui/button";

import { FileMarkdownPreview } from "../files/FileMarkdownPreview";
import { PreviewPositionKey } from "../files/previewPosition";
import { type InstructionFile, saveInstructions } from "./instructionFiles";
import { useProjectFileQuery } from "../files/projectFilesQueryState";

const MarkdownFileEditor = lazy(async () => ({
  default: (await import("../files/MarkdownFileEditor")).MarkdownDraftEditor,
}));

export function ProjectInstructionsPage({ projectRef }: { projectRef: ScopedProjectRef | null }) {
  const gt = useGT();
  const back = useNavigateToMainApp();
  const liveProject = useProject(projectRef);
  // A disconnect can drop the shell snapshot. Keep the open document mounted with its original root.
  const [project, setProject] = useState(liveProject);
  if (!project && liveProject) setProject(liveProject);
  const environment = useEnvironment(projectRef?.environmentId ?? null);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron>
        <FilePenLineIcon className="size-4 shrink-0 text-muted-foreground" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          {project?.title ?? gt`Project instructions`}
        </h1>
        {environment ? (
          <span className="truncate text-xs text-muted-foreground">{environment.label}</span>
        ) : null}
        <div className="[-webkit-app-region:no-drag]">
          <Button size="sm" variant="ghost-muted" onClick={() => void back()}>
            <ArrowLeftIcon />
            {gt`Back to chat`}
          </Button>
        </div>
      </WorkspacePageHeader>
      {project ? (
        <InstructionsDocument
          key={JSON.stringify([project.environmentId, project.id, project.workspaceRoot])}
          projectRef={scopeProjectRef(project.environmentId, project.id)}
          cwd={project.workspaceRoot}
          available={
            liveProject?.workspaceRoot === project.workspaceRoot &&
            environment?.connection.phase === "connected"
          }
        />
      ) : (
        <p className="m-auto text-sm text-muted-foreground">{gt`This project is unavailable. Select it again from the sidebar.`}</p>
      )}
    </SidebarInset>
  );
}

export function InstructionsDocument({
  projectRef,
  cwd,
  available = true,
}: {
  projectRef: ScopedProjectRef;
  cwd: string;
  available?: boolean;
}) {
  const gt = useGT();
  const root = useProjectFileQuery(projectRef.environmentId, cwd, "AGENTS.md");
  const singular = useProjectFileQuery(projectRef.environmentId, cwd, "AGENT.md", root.isMissing);
  const canWrite = useEnvironmentScope(projectRef.environmentId, AuthFilesystemWriteScope);
  const [draft, setDraft] = useState<InstructionFile | null>(null);
  const [mode, setMode] = useState<"edit" | "source" | "preview">("edit");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"conflict" | "failed" | null>(null);
  const file = root.isMissing ? singular : root;
  const missing = root.isMissing && singular.isMissing;
  const pending = root.isPending || (root.isMissing && singular.isPending);
  const current: InstructionFile = draft ?? {
    relativePath: root.isMissing && !singular.isMissing ? "AGENT.md" : "AGENTS.md",
    original: file.data?.contents ?? null,
    contents: file.data?.contents ?? "",
  };
  const { relativePath, contents } = current;
  const dirty = draft !== null && contents !== current.original;
  const writable =
    available &&
    canWrite &&
    !file.data?.truncated &&
    !file.data?.readOnly &&
    (missing || !file.error);
  const selected = !writable && mode === "edit" ? "preview" : mode;
  useBlocker({
    shouldBlockFn: async () =>
      saving ||
      (dirty &&
        !(await requestConfirmDialog(
          gt`Leave without saving? Your changes to this file are lost.`,
          { variant: "destructive" },
        ))),
    enableBeforeUnload: () => dirty || saving,
  });
  const save = async () => {
    if (!dirty || saving || !writable) return;
    setSaving(true);
    const result = await saveInstructions(projectRef.environmentId, cwd, current).catch(
      () => "failed" as const,
    );
    setSaving(false);
    if (result !== "saved") {
      setProblem(result);
      return;
    }
    setProblem(null);
    setDraft((latest) =>
      latest && latest.contents !== contents ? { ...latest, original: contents } : null,
    );
  };
  const edit = (value: string) => setDraft({ ...current, contents: value });
  if (!draft && pending && !file.data)
    return (
      <p className="m-auto text-sm text-muted-foreground">{gt`Loading project instructions…`}</p>
    );
  if (!draft && !missing && (file.error || !file.data))
    return (
      <div className="m-auto flex max-w-lg flex-col items-center gap-3 p-6 text-sm">
        <p role="alert">
          {file.error ?? gt`This project is unavailable. Select it again from the sidebar.`}
        </p>
        <Button
          variant="outline"
          onClick={() => {
            root.refresh();
            singular.refresh();
          }}
        >
          <RefreshCwIcon />
          {gt`Retry`}
        </Button>
      </div>
    );
  if (missing && !draft)
    return (
      <div className="m-auto flex max-w-lg flex-col items-center gap-3 p-6 text-sm">
        <p>{gt`This project has no AGENTS.md or AGENT.md.`}</p>
        <Button disabled={!available || !canWrite} onClick={() => setDraft(current)}>
          <FilePenLineIcon />
          {gt`Create AGENTS.md`}
        </Button>
      </div>
    );
  return (
    <PreviewPositionKey
      value={JSON.stringify([projectRef.environmentId, "project-instructions", cwd, relativePath])}
    >
      <div
        className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            void save();
          }
        }}
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
          <div className="flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
            <Button
              size="compact"
              variant={selected === "edit" ? "outline" : "ghost-muted"}
              aria-label={gt`Edit Markdown`}
              aria-pressed={selected === "edit"}
              disabled={!writable}
              onClick={() => setMode("edit")}
            >
              <PencilIcon />
              {gt`Edit`}
            </Button>
            <Button
              size="compact"
              variant={selected === "source" ? "outline" : "ghost-muted"}
              aria-label={gt`Markdown source`}
              aria-pressed={selected === "source"}
              onClick={() => setMode("source")}
            >
              <CodeIcon />
              {gt`Source`}
            </Button>
            <Button
              size="compact"
              variant={selected === "preview" ? "outline" : "ghost-muted"}
              aria-label={gt`Preview Markdown`}
              aria-pressed={selected === "preview"}
              onClick={() => setMode("preview")}
            >
              <EyeIcon />
              {gt`Preview`}
            </Button>
          </div>
          <code className="mr-auto hidden text-xs text-muted-foreground sm:block">
            {relativePath}
          </code>
          <Button size="sm" disabled={!dirty || !writable || saving} onClick={() => void save()}>
            {saving ? gt`Saving…` : gt`Save`}
          </Button>
        </div>
        {file.data?.truncated ? (
          <p
            role="alert"
            className="px-4 py-2 text-sm text-warning"
          >{gt`This file is too large to edit here.`}</p>
        ) : null}
        {problem || (draft && !missing && file.error) ? (
          <p role="alert" className="px-4 py-2 text-sm text-destructive-foreground">
            {problem === "conflict"
              ? gt`The file changed elsewhere. Copy your draft before reopening the file.`
              : gt`Could not verify the save. Your draft is still here. Check the connection and try again.`}
          </p>
        ) : null}
        {selected === "edit" ? (
          <Suspense
            fallback={<p className="m-auto text-sm text-muted-foreground">{gt`Loading editor…`}</p>}
          >
            <MarkdownFileEditor
              cwd={cwd}
              relativePath={relativePath}
              contents={contents}
              workspaceMutationId={null}
              onChange={edit}
            />
          </Suspense>
        ) : selected === "source" ? (
          <textarea
            aria-label={gt`Markdown source`}
            className="min-h-0 flex-1 resize-none px-6 py-5 font-mono text-sm leading-relaxed outline-none"
            spellCheck={false}
            readOnly={!writable}
            value={contents}
            onChange={(event) => edit(event.target.value)}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <FileMarkdownPreview
              cwd={cwd}
              relativePath={relativePath}
              text={contents}
              workspaceMutationId={null}
            />
          </div>
        )}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
          <span className="min-w-0 break-all font-mono">
            {cwd.replace(/[\\/]$/, "")}
            {cwd.includes("\\") ? "\\" : "/"}
            {relativePath}
          </span>
          <span role="status">
            {!writable ? gt`Read only` : dirty ? gt`Unsaved changes` : gt`Saved`}
          </span>
        </footer>
      </div>
    </PreviewPositionKey>
  );
}
