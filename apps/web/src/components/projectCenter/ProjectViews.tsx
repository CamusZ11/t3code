import {
  SAVED_VIEW_NAME_MAX_LENGTH,
  SavedViewIdentity,
  savedViewNameError,
} from "@t3tools/client-runtime/saved-views";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  BookmarkIcon,
  BookmarkPlusIcon,
  CheckIcon,
  LaptopIcon,
  PencilLineIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  StarIcon,
  Trash2Icon,
  WifiOffIcon,
} from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import { getLocalStorageItem, useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { randomUUID } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const projectTagMaxLength = 32;
const TagName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(projectTagMaxLength));
const ProjectViewSchema = Schema.Struct({
  search: Schema.String,
  device: Schema.String,
  status: Schema.Literals(["all", "planned", "active", "paused", "completed"]),
  layout: Schema.Literals(["cards", "list", "board"]),
  sort: Schema.Literals(["recent", "name"]),
  tags: Schema.Array(TagName),
  starred: Schema.Boolean,
  multi: Schema.Boolean,
  offline: Schema.Boolean,
  archived: Schema.Boolean,
});

export type ProjectView = typeof ProjectViewSchema.Type;

const SavedProjectView = Schema.Struct({
  ...SavedViewIdentity.fields,
  view: ProjectViewSchema,
});

const ProjectViewPreferences = Schema.Struct({
  customTags: Schema.Array(TagName),
  views: Schema.Array(SavedProjectView),
});

type ProjectViewPreferences = typeof ProjectViewPreferences.Type;
const storageKey = "t3.projectCenter.views";
const emptyPreferences: ProjectViewPreferences = { customTags: [], views: [] };
const serializePreferences = Schema.encodeSync(Schema.fromJsonString(ProjectViewPreferences));

function useProjectViewPreferences() {
  return useLocalStorage(storageKey, emptyPreferences, ProjectViewPreferences);
}

export function useCustomProjectTags(): readonly string[] {
  return useProjectViewPreferences()[0].customTags;
}

const tagColors = [
  "text-blue-700 dark:text-blue-300",
  "text-emerald-700 dark:text-emerald-300",
  "text-amber-800 dark:text-amber-300",
  "text-violet-700 dark:text-violet-300",
  "text-rose-700 dark:text-rose-300",
  "text-cyan-800 dark:text-cyan-300",
] as const;

function tagColor(tag: string) {
  let hash = 0;
  for (const char of tag.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return tagColors[(hash >>> 0) % tagColors.length];
}

export function ProjectTag({
  tag,
  active = false,
  onClick,
}: {
  tag: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      label={tag}
      render={
        <Button
          size="xs-pill"
          variant={active ? "default" : "secondary"}
          aria-pressed={active}
          aria-label={tag}
          onClick={onClick}
        />
      }
    >
      {active && <CheckIcon aria-hidden />}
      <span className={active ? "max-w-36 truncate" : `max-w-36 truncate ${tagColor(tag)}`}>
        {tag}
      </span>
    </SharedTooltipTrigger>
  );
}

const quickFilters = {
  starred: StarIcon,
  multi: LaptopIcon,
  offline: WifiOffIcon,
  archived: ArchiveIcon,
} as const;
type QuickFilter = keyof typeof quickFilters;

function toggleTag(view: ProjectView, tag: string): ProjectView {
  return {
    ...view,
    tags: view.tags.includes(tag)
      ? view.tags.filter((value) => value !== tag)
      : [...view.tags, tag],
  };
}

function renameTag(tags: readonly string[], oldTag: string, newTag: string) {
  return [...new Set(tags.map((tag) => (tag === oldTag ? newTag : tag)))];
}

function sameView(a: ProjectView, b: ProjectView) {
  return (
    a.search === b.search &&
    a.device === b.device &&
    a.status === b.status &&
    a.layout === b.layout &&
    a.sort === b.sort &&
    a.starred === b.starred &&
    a.multi === b.multi &&
    a.offline === b.offline &&
    a.archived === b.archived &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag) => b.tags.includes(tag))
  );
}

export function ProjectViews({
  view,
  onChange,
  tags,
  counts,
  onRenameTag,
  busy,
  children,
}: {
  view: ProjectView;
  onChange: (view: ProjectView) => void;
  tags: readonly string[];
  counts: Record<QuickFilter, number>;
  onRenameTag: (oldTag: string, newTag: string, afterSave: () => void) => Promise<boolean>;
  busy: boolean;
  children?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [preferences, setPreferences] = useProjectViewPreferences();
  const [viewDialog, setViewDialog] = useState(false);
  const [viewName, setViewName] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [manageTags, setManageTags] = useState(false);
  const [tagName, setTagName] = useState("");
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [savingTag, setSavingTag] = useState(false);
  const savingTagRef = useRef(false);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const choices = [...new Set([...tags, ...preferences.customTags, ...view.tags])].toSorted(
    (left, right) => left.localeCompare(right),
  );
  const labels = {
    starred: gt`Starred`,
    multi: gt`Multi-device`,
    offline: gt`Has offline device`,
    archived: gt`Archived`,
  } satisfies Record<QuickFilter, string>;

  function persist(update: (current: ProjectViewPreferences) => ProjectViewPreferences) {
    let written: ProjectViewPreferences | undefined;
    setPreferences((current) => {
      written = update(current);
      return written;
    });
    try {
      const stored = getLocalStorageItem(storageKey, ProjectViewPreferences);
      if (stored && written && serializePreferences(stored) === serializePreferences(written)) {
        return true;
      }
    } catch {
      // Browser settings may block local storage.
    }
    toastManager.add({
      type: "error",
      title: gt`Could not save Project Center preferences`,
      description: gt`Local storage is unavailable or full. Try again after freeing space or allowing storage.`,
    });
    return false;
  }

  const trimmedName = viewName.trim();
  const viewNameError = savedViewNameError(viewName, preferences.views, undefined, messages);
  const deletedView = preferences.views.find(({ id }) => id === deleteId);
  const openSavedViews = () => {
    setViewName("");
    setDeleteId(null);
    setViewDialog(true);
  };
  const saveView = () => {
    if (viewNameError) return;
    let duplicate = false;
    const id = randomUUID();
    if (
      !persist((current) => {
        duplicate = savedViewNameError(trimmedName, current.views, undefined, messages) !== null;
        return duplicate
          ? current
          : {
              ...current,
              views: [...current.views, { id, name: trimmedName, view }],
            };
      }) ||
      duplicate
    )
      return;
    setViewDialog(false);
  };

  const trimmedTag = tagName.trim();
  const tagExists = choices.some(
    (tag) => tag !== editingTag && tag.toLowerCase() === trimmedTag.toLowerCase(),
  );
  const completeTagRename = useStableCallback(
    (oldTag: string, newTag: string, localOnly = false) => {
      const savedLocally = persist((current) => ({
        customTags: renameTag(current.customTags, oldTag, newTag),
        views: current.views.map((saved) => ({
          ...saved,
          view: { ...saved.view, tags: renameTag(saved.view.tags, oldTag, newTag) },
        })),
      }));
      if (!savedLocally && localOnly) return;
      if (view.tags.includes(oldTag)) {
        onChange({ ...view, tags: renameTag(view.tags, oldTag, newTag) });
      }
      if (editingTag === oldTag && trimmedTag === newTag) {
        setEditingTag(null);
        setTagName("");
      }
    },
  );
  const saveTag = async () => {
    if (busy || savingTagRef.current || !trimmedTag || tagExists || editingTag === trimmedTag) {
      return;
    }
    if (editingTag === null) {
      if (
        persist((current) =>
          current.customTags.some((tag) => tag.toLowerCase() === trimmedTag.toLowerCase())
            ? current
            : {
                ...current,
                customTags: [...current.customTags, trimmedTag],
              },
        )
      )
        setTagName("");
      return;
    }
    const oldTag = editingTag;
    if (!tags.includes(oldTag)) {
      completeTagRename(oldTag, trimmedTag, true);
      return;
    }
    savingTagRef.current = true;
    setSavingTag(true);
    await Promise.resolve()
      .then(() => onRenameTag(oldTag, trimmedTag, () => completeTagRename(oldTag, trimmedTag)))
      .catch(() => false);
    savingTagRef.current = false;
    setSavingTag(false);
  };

  const allTagsLabel = gt`All tags`;
  const managementLabel = gt`Manage tags`;
  const saveViewLabel = gt`Save view`;
  const showSavedLabel = gt`Saved views`;
  const tagsLabel = gt`Tags`;
  const viewFiltersLabel = gt`Views`;
  return (
    <>
      <div className="flex items-start gap-3">
        <span className="w-10 shrink-0 pt-1 text-xs text-muted-foreground">{tagsLabel}</span>
        <div
          role="group"
          aria-label={tagsLabel}
          className="flex min-w-0 flex-wrap items-center gap-1.5"
        >
          <Button
            size="xs-pill"
            variant={view.tags.length === 0 ? "default" : "ghost-muted"}
            aria-label={allTagsLabel}
            aria-pressed={view.tags.length === 0}
            onClick={() => onChange({ ...view, tags: [] })}
          >
            {gt`All`}
          </Button>
          {choices.map((tag) => (
            <ProjectTag
              key={tag}
              tag={tag}
              active={view.tags.includes(tag)}
              onClick={() => onChange(toggleTag(view, tag))}
            />
          ))}
          <SharedTooltipTrigger
            label={managementLabel}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={managementLabel}
                onClick={() => {
                  setEditingTag(null);
                  setTagName("");
                  setManageTags(true);
                }}
              />
            }
          >
            <SlidersHorizontalIcon aria-hidden />
          </SharedTooltipTrigger>
        </div>
      </div>
      <div className="flex items-start gap-3">
        <span className="w-10 shrink-0 pt-1 text-xs text-muted-foreground">{viewFiltersLabel}</span>
        <div
          role="group"
          aria-label={viewFiltersLabel}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
        >
          {(Object.entries(quickFilters) as [QuickFilter, typeof StarIcon][]).map(
            ([filter, Icon]) => (
              <Button
                key={filter}
                size="xs-pill"
                variant={view[filter] ? "secondary" : "outline"}
                aria-pressed={view[filter]}
                onClick={() => onChange({ ...view, [filter]: !view[filter] })}
              >
                <Icon aria-hidden />
                {labels[filter]}
                <span className="tabular-nums text-muted-foreground">{counts[filter]}</span>
              </Button>
            ),
          )}
          {preferences.views.map((saved) => {
            const active = sameView(saved.view, view);
            return (
              <SharedTooltipTrigger
                key={saved.id}
                label={saved.name}
                render={
                  <Button
                    size="xs-pill"
                    variant={active ? "secondary" : "outline"}
                    aria-pressed={active}
                    onClick={() => onChange(saved.view)}
                  />
                }
              >
                <BookmarkIcon aria-hidden />
                <span className="max-w-32 truncate">{saved.name}</span>
              </SharedTooltipTrigger>
            );
          })}
          <Button size="xs" variant="ghost-muted" onClick={openSavedViews}>
            <BookmarkPlusIcon aria-hidden />
            {preferences.views.length > 0 ? showSavedLabel : saveViewLabel}
          </Button>
        </div>
        {children && <div className="ml-auto shrink-0">{children}</div>}
      </div>
      <Dialog
        open={viewDialog}
        onOpenChange={(open) => {
          if (!open) setViewDialog(false);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              {deletedView
                ? gt`Delete saved view`
                : preferences.views.length
                  ? showSavedLabel
                  : saveViewLabel}
            </DialogTitle>
            <DialogDescription>
              {deletedView
                ? gt`Delete ${{ name: deletedView.name }} from this device? Your projects and tags will remain.`
                : gt`Save the current filters, sorting, and layout on this device.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {deletedView ? null : (
              <>
                {preferences.views.map((saved) => (
                  <div key={saved.id} className="flex items-center justify-between gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        onChange(saved.view);
                        setViewDialog(false);
                      }}
                    >
                      <BookmarkIcon aria-hidden />
                      <span className="max-w-52 truncate">{saved.name}</span>
                    </Button>
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      aria-label={gt`Delete view ${{ name: saved.name }}`}
                      onClick={() => setDeleteId(saved.id)}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  </div>
                ))}
                <form
                  id={`${formId}-view`}
                  className="grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    saveView();
                  }}
                >
                  <Label htmlFor={`${formId}-view-name`}>{gt`View name`}</Label>
                  <Input
                    id={`${formId}-view-name`}
                    maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
                    value={viewName}
                    aria-invalid={Boolean(trimmedName && viewNameError)}
                    aria-describedby={
                      trimmedName && viewNameError ? `${formId}-view-error` : undefined
                    }
                    onValueChange={setViewName}
                  />
                  {trimmedName && viewNameError && (
                    <p id={`${formId}-view-error`} className="text-sm text-destructive-foreground">
                      {viewNameError}
                    </p>
                  )}
                </form>
              </>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => (deletedView ? setDeleteId(null) : setViewDialog(false))}
            >
              {gt`Cancel`}
            </Button>
            {deletedView ? (
              <Button
                variant="destructive"
                onClick={() => {
                  if (
                    persist((current) => ({
                      ...current,
                      views: current.views.filter(({ id }) => id !== deletedView.id),
                    }))
                  )
                    setDeleteId(null);
                }}
              >
                {gt`Delete view`}
              </Button>
            ) : (
              <Button type="submit" form={`${formId}-view`} disabled={viewNameError !== null}>
                {saveViewLabel}
              </Button>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      <Dialog
        open={manageTags}
        onOpenChange={(open) => {
          if (!open && !savingTagRef.current) setManageTags(false);
        }}
      >
        <DialogPopup showCloseButton={!savingTag}>
          <DialogHeader>
            <DialogTitle>{managementLabel}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {choices.length > 0 && (
              <ul className="grid max-h-52 gap-1 overflow-y-auto">
                {choices.map((tag) => (
                  <li key={tag} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 wrap-anywhere text-sm">{tag}</span>
                    <Button
                      aria-label={gt`Rename tag ${{ name: tag }}`}
                      aria-pressed={editingTag === tag}
                      variant={editingTag === tag ? "secondary" : "ghost-muted"}
                      disabled={busy || savingTag}
                      size="icon-sm"
                      onClick={() => {
                        setEditingTag(tag);
                        setTagName(tag);
                        tagInputRef.current?.focus();
                      }}
                    >
                      <PencilLineIcon aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form
              id={`${formId}-tag`}
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void saveTag();
              }}
            >
              <Label htmlFor={`${formId}-tag-name`}>
                {editingTag ? gt`Rename tag` : gt`New tag`}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  ref={tagInputRef}
                  id={`${formId}-tag-name`}
                  value={tagName}
                  maxLength={projectTagMaxLength}
                  disabled={savingTag}
                  aria-invalid={tagExists || undefined}
                  aria-describedby={tagExists ? `${formId}-tag-error` : undefined}
                  onValueChange={setTagName}
                />
                {editingTag && (
                  <Button
                    variant="outline"
                    disabled={savingTag}
                    onClick={() => {
                      setEditingTag(null);
                      setTagName("");
                    }}
                  >
                    {gt`Cancel`}
                  </Button>
                )}
              </div>
              {tagExists && (
                <p id={`${formId}-tag-error`} className="text-sm text-destructive-foreground">
                  {gt`A tag with this name already exists.`}
                </p>
              )}
              {editingTag && !tagExists && (
                <p className="text-sm text-muted-foreground">
                  {gt`Renaming updates projects and saved views that use this tag.`}
                </p>
              )}
            </form>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={savingTag} onClick={() => setManageTags(false)}>
              {gt`Done`}
            </Button>
            <Button
              type="submit"
              form={`${formId}-tag`}
              disabled={busy || savingTag || !trimmedTag || tagExists || trimmedTag === editingTag}
            >
              {editingTag === null && <PlusIcon aria-hidden />}
              {savingTag ? gt`Saving…` : editingTag ? gt`Rename tag` : gt`Add tag`}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
