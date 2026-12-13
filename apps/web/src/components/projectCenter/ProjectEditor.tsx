import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectCenterMetadata,
} from "@t3tools/contracts";
import {
  findProjectByPath,
  preferredPathSeparator,
  resolveProjectPathForDispatch,
} from "@t3tools/client-runtime/state/projects";
import { getFilesystemBrowsePath } from "@t3tools/client-runtime/state/filesystem";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import { useGT, useMessages } from "gt-react";
import { ArrowUpIcon, CheckIcon, FolderIcon, FolderOpenIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { useProjects } from "~/state/entities";
import { readEnvironment, useEnvironments } from "~/state/environments";
import { filesystemEnvironment, useFilesystemReadAccess } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";
import { readEnvironmentScope, useEnvironmentsWithScope } from "~/state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { Textarea } from "../ui/textarea";

type ProjectStatus = ProjectCenterMetadata["status"];
const tagLimit = 24;
const tagLength = 32;
const nextStepLength = 500;

export interface ProjectEditorValue {
  title: string;
  environmentId: EnvironmentId;
  workspaceRoot: string;
  status: ProjectStatus;
  tags: readonly string[];
  nextStep: string;
}

interface ProjectEditorProps {
  project?: EnvironmentProject | undefined;
  initialEnvironmentId: EnvironmentId | null;
  initialStatus: ProjectStatus;
  initialTags: readonly string[];
  tags: readonly string[];
  onClose: () => void;
  onSave: (data: ProjectEditorValue) => Promise<boolean>;
}

function normalizedWorkspaceRoot(path: string, os: string | undefined) {
  const trimmed = path.trim();
  const windowsPath = isWindowsAbsolutePath(trimmed);
  const posixPath = trimmed.startsWith("/") && !windowsPath;
  if (
    !(
      trimmed === "~" ||
      trimmed.startsWith("~/") ||
      (os === "windows" ? windowsPath || trimmed.startsWith("~\\") : posixPath)
    )
  )
    return null;
  return resolveProjectPathForDispatch(trimmed, null, os === "windows" ? "Win32" : (os ?? ""));
}

function browseFolder(path: string) {
  return /[\\/]$/.test(path) ? path : path + preferredPathSeparator(path);
}

export function ProjectEditor({
  project,
  initialEnvironmentId,
  initialStatus,
  initialTags,
  tags,
  onClose,
  onSave,
}: ProjectEditorProps) {
  const gt = useGT();
  const messages = useMessages();
  const formId = useId();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const operableIds = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const eligible = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.projectCenter === true &&
      operableIds.has(environment.environmentId),
  );

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState(
    project?.environmentId ?? initialEnvironmentId ?? eligible[0]?.environmentId ?? null,
  );
  const environmentId = selectedEnvironmentId ?? eligible[0]?.environmentId ?? null;
  const target = eligible.find((environment) => environment.environmentId === environmentId);
  const os = target?.serverConfig?.environment.platform.os;
  const [title, setTitle] = useState(project?.title ?? "");
  const [workspaceRoot, setWorkspaceRoot] = useState(project?.workspaceRoot ?? "");
  const [browseDirectory, setBrowseDirectory] = useState<string | null>(null);
  const [status, setStatus] = useState(project?.center?.status ?? initialStatus);
  const [selectedTags, setSelectedTags] = useState<readonly string[]>(
    project ? (project.center?.tags ?? []) : initialTags.slice(0, tagLimit),
  );
  const [customTag, setCustomTag] = useState("");
  const [nextStep, setNextStep] = useState(project?.center?.nextStep ?? "");
  const [error, setError] = useState<{ field?: "title" | "path" | "tag"; message: string } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const canBrowse = useFilesystemReadAccess(
    project === undefined && target ? target.environmentId : null,
    messages,
  ).canReadFiles;
  const browse = useEnvironmentQuery(
    target && canBrowse && browseDirectory !== null
      ? filesystemEnvironment.browse({
          environmentId: target.environmentId,
          input: { partialPath: browseDirectory },
        })
      : null,
    messages,
  );
  const browseResult = browse.data;
  const parentFolder = browseResult
    ? getFilesystemBrowsePath(
        browseFolder(browseResult.parentPath),
        os === "windows" ? "Win32" : os,
      ).parentPath
    : null;
  const statuses = {
    planned: gt`Planned`,
    active: gt`In progress`,
    paused: gt`Paused`,
    completed: gt`Completed`,
  } satisfies Record<ProjectStatus, string>;
  const choices = [...new Set([...tags, ...selectedTags])];
  const statusEntries = Object.entries(statuses) as [ProjectStatus, string][];

  const includeTag = (value: string) => {
    if (selectedTags.includes(value)) return selectedTags;
    if (selectedTags.length >= tagLimit) {
      setError({ field: "tag", message: gt`Select up to ${{ count: tagLimit }} tags.` });
      return null;
    }
    return [...selectedTags, value];
  };

  const clearError = () => setError(null);
  const pendingTag = customTag.trim();
  const resolvedTag =
    choices.find((choice) => choice.toLowerCase() === pendingTag.toLowerCase()) ?? pendingTag;
  const addTag = () => {
    if (!pendingTag) return;
    const nextTags = includeTag(resolvedTag);
    if (!nextTags) return;
    setSelectedTags(nextTags);
    setCustomTag("");
    clearError();
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingRef.current || !target) return;
    const environment = readEnvironment(target.environmentId);
    if (
      environment?.connection.phase !== "connected" ||
      environment.serverConfig?.environment.capabilities.projectCenter !== true ||
      !readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope)
    ) {
      setError({ message: gt`The selected device can no longer save this project.` });
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError({ field: "title", message: gt`Enter a project name.` });
      event.currentTarget.querySelector<HTMLInputElement>("[name=title]")?.focus();
      return;
    }

    const path =
      project?.workspaceRoot ??
      normalizedWorkspaceRoot(workspaceRoot, environment.serverConfig.environment.platform.os);
    if (
      path === null ||
      (project === undefined &&
        findProjectByPath(
          projects.filter((candidate) => candidate.environmentId === target.environmentId),
          path,
        ))
    ) {
      setError({
        field: "path",
        message:
          path === null
            ? gt`Enter the full path to an existing folder on this device.`
            : gt`This folder is already registered as a project on this device.`,
      });
      event.currentTarget.querySelector<HTMLInputElement>("[name=path]")?.focus();
      return;
    }

    const nextTags = pendingTag ? includeTag(resolvedTag) : selectedTags;
    if (!nextTags) return;
    savingRef.current = true;
    setSaving(true);
    clearError();
    const saved = await Promise.resolve()
      .then(() =>
        onSave({
          title: trimmedTitle,
          environmentId: target.environmentId,
          workspaceRoot: path,
          status,
          tags: nextTags,
          nextStep: nextStep.trim(),
        }),
      )
      .catch(() => false);
    savingRef.current = false;
    setSaving(false);
    if (saved) onClose();
    else setError({ message: gt`Could not save the project. Your changes are still here.` });
  };

  const titleLabel = gt`Project name`;
  const locationLabel = gt`Running device`;
  const pathLabel = gt`Project folder`;
  const statusLabel = gt`Project status`;
  const tagsLabel = gt`Project tags`;
  const addLabel = gt`Add project`;
  const errorId = `${formId}-error`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !savingRef.current) onClose();
      }}
    >
      <DialogPopup
        showCloseButton={!saving}
        initialFocus={() => document.getElementById(`${formId}-title`)}
      >
        <DialogHeader>
          <DialogTitle>{project ? gt`Edit project` : addLabel}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form id={formId} className="grid min-w-0 gap-4" onSubmit={(event) => void save(event)}>
            {project?.center?.members.length ? (
              <p className="text-xs text-muted-foreground">{gt`Changes to the name, status, tags and next step apply to all linked folders.`}</p>
            ) : null}
            <div className="grid gap-2">
              <Label htmlFor={`${formId}-title`}>{titleLabel}</Label>
              <Input
                id={`${formId}-title`}
                name="title"
                autoComplete="off"
                aria-invalid={error?.field === "title" || undefined}
                aria-describedby={error?.field === "title" ? errorId : undefined}
                value={title}
                disabled={saving}
                onValueChange={(value) => {
                  setTitle(value);
                  clearError();
                }}
              />
            </div>
            {!project && (
              <>
                <div className="grid gap-2">
                  <Label htmlFor={`${formId}-device`}>{locationLabel}</Label>
                  <Select
                    value={target?.environmentId ?? null}
                    disabled={saving || eligible.length === 0}
                    onValueChange={(value) => {
                      if (value) setSelectedEnvironmentId(value);
                      setWorkspaceRoot("");
                      setBrowseDirectory(null);
                      clearError();
                    }}
                  >
                    <SelectTrigger id={`${formId}-device`}>
                      <span className="min-w-0 truncate">
                        {target?.label ?? gt`Choose a device`}
                      </span>
                    </SelectTrigger>
                    <SelectPopup>
                      {eligible.map((environment) => (
                        <SelectItem
                          key={environment.environmentId}
                          value={environment.environmentId}
                        >
                          {environment.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor={`${formId}-path`}>{pathLabel}</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`${formId}-path`}
                      name="path"
                      font="mono"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={4096}
                      aria-invalid={error?.field === "path" || undefined}
                      aria-describedby={error?.field === "path" ? errorId : undefined}
                      disabled={saving || !target}
                      value={workspaceRoot}
                      onValueChange={(value) => {
                        if (target) setSelectedEnvironmentId(target.environmentId);
                        setWorkspaceRoot(value);
                        setBrowseDirectory(null);
                        clearError();
                      }}
                    />
                    {canBrowse && (
                      <Button
                        variant="outline"
                        disabled={saving}
                        aria-expanded={browseDirectory !== null}
                        onClick={() => {
                          if (target) setSelectedEnvironmentId(target.environmentId);
                          setBrowseDirectory(
                            browseDirectory === null
                              ? browseFolder(normalizedWorkspaceRoot(workspaceRoot, os) ?? "~")
                              : null,
                          );
                        }}
                      >
                        <FolderOpenIcon />
                        {gt`Browse`}
                      </Button>
                    )}
                  </div>
                  {canBrowse && browseDirectory !== null && (
                    <div className="grid gap-2 rounded-lg border p-2">
                      {!browseResult && !browse.error && (
                        <p className="px-2 text-sm text-muted-foreground">{gt`Loading folders…`}</p>
                      )}
                      {browse.error ? (
                        <p role="alert" className="px-2 text-sm text-destructive">
                          {browse.error}
                        </p>
                      ) : browseResult ? (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2 px-2">
                            <code className="min-w-0 wrap-anywhere text-xs text-muted-foreground">
                              {browseResult.parentPath}
                            </code>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={saving}
                              onClick={() => {
                                setWorkspaceRoot(browseResult.parentPath);
                                setBrowseDirectory(null);
                                clearError();
                              }}
                            >
                              {gt`Choose this folder`}
                            </Button>
                          </div>
                          <ul className="grid max-h-36 overflow-y-auto">
                            {parentFolder && (
                              <li>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={saving}
                                  onClick={() => setBrowseDirectory(browseFolder(parentFolder))}
                                >
                                  <ArrowUpIcon />
                                  {gt`Parent folder`}
                                </Button>
                              </li>
                            )}
                            {browseResult.entries.map((entry) => (
                              <li key={entry.fullPath}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={saving}
                                  onClick={() => setBrowseDirectory(browseFolder(entry.fullPath))}
                                >
                                  <FolderIcon />
                                  <span className="min-w-0 truncate">{entry.name}</span>
                                </Button>
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              </>
            )}
            {!target && (
              <p className="text-sm text-muted-foreground" role="status">
                {eligible.length > 0 && !project
                  ? gt`Choose a device that can save projects.`
                  : gt`Connect a device with Project Center support and project editing access.`}
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor={`${formId}-status`}>{statusLabel}</Label>
              <Select
                value={status}
                disabled={saving}
                onValueChange={(value) => {
                  if (value) setStatus(value);
                }}
              >
                <SelectTrigger id={`${formId}-status`}>{statuses[status]}</SelectTrigger>
                <SelectPopup>
                  {statusEntries.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-2 text-sm font-medium">{tagsLabel}</legend>
              {choices.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {choices.map((tag) => {
                    const selected = selectedTags.includes(tag);
                    return (
                      <Button
                        key={tag}
                        aria-pressed={selected}
                        variant={selected ? "secondary" : "outline"}
                        size="xs-pill"
                        disabled={saving}
                        onClick={() => {
                          if (selected) {
                            setSelectedTags(selectedTags.filter((value) => value !== tag));
                            clearError();
                          } else {
                            const nextTags = includeTag(tag);
                            if (nextTags) {
                              setSelectedTags(nextTags);
                              clearError();
                            }
                          }
                        }}
                      >
                        {selected && <CheckIcon />}
                        <span className="max-w-52 truncate">{tag}</span>
                      </Button>
                    );
                  })}
                </div>
              )}
              <div className="flex items-center gap-2">
                <Input
                  aria-label={gt`New tag`}
                  placeholder={gt`New tag`}
                  aria-invalid={error?.field === "tag" || undefined}
                  aria-describedby={error?.field === "tag" ? errorId : undefined}
                  maxLength={tagLength}
                  disabled={saving}
                  value={customTag}
                  onValueChange={(value) => {
                    setCustomTag(value);
                    clearError();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      addTag();
                    }
                  }}
                />
                <Button variant="outline" disabled={saving || !pendingTag} onClick={addTag}>
                  <PlusIcon />
                  {gt`Add tag`}
                </Button>
              </div>
            </fieldset>
            <div className="grid gap-2">
              <Label htmlFor={`${formId}-next`}>{gt`Next step`}</Label>
              <Textarea
                id={`${formId}-next`}
                rows={2}
                maxLength={nextStepLength}
                disabled={saving}
                value={nextStep}
                onChange={(event) => setNextStep(event.currentTarget.value)}
              />
            </div>
            {error && (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {error.message}
              </p>
            )}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            {gt`Cancel`}
          </Button>
          <Button type="submit" form={formId} disabled={saving || !target}>
            {saving ? gt`Saving…` : project ? gt`Save changes` : addLabel}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
