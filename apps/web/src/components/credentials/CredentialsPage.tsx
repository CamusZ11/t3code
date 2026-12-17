import {
  INFRA_CREDENTIAL_FIELDS,
  type InfraCategory,
  type InfraCredentialsBridge,
  type InfraList,
  type InfraSummary,
} from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SidebarInset } from "../ui/sidebar";
import {
  appTypes,
  categories,
  fields,
  getCredentialAppPlatform,
  getCredentialAppType,
} from "./credentialLabels";
import { CredentialFields, readPatch, type Draft } from "./CredentialFields";
import { useCredentialReveal, unavailable, type Failure } from "./useCredentialReveal";

const categoryKeys = Object.keys(categories) as InfraCategory[];
function focusNewRow(row: HTMLTableRowElement | null) {
  row?.querySelector<HTMLElement>("input,textarea,[role=combobox]")?.focus();
}

export function CredentialsPage({ bridge }: { bridge: InfraCredentialsBridge }) {
  const gt = useGT();
  const m = useMessages();
  const back = useNavigateToMainApp();
  const [list, setList] = useState<InfraList | null>(null);
  const [category, setCategory] = useState<InfraCategory>("server");
  const [query, setQuery] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [writing, setWriting] = useState(false);
  const [revision, setRevision] = useState(0);
  const editor = useRef<HTMLTableSectionElement>(null);
  const dirty =
    draft !== null &&
    (Object.keys(draft.changes).length > 0 || Object.keys(draft.edits).length > 0);
  const adding = draft?.row === null;
  const emptyNew =
    adding &&
    !Object.entries(draft.changes).some(
      ([field, value]) => field !== "serverType" && field !== "appType" && value.trim(),
    ) &&
    !Object.keys(draft.edits).length;
  const stale = error === "conflict";
  const blocked = writing || stale;
  const { active, hide, reveal } = useCredentialReveal(bridge, setError);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyRequest = useRef(0);
  const copyTimer = useRef<number | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the transient clipboard feedback timer when leaving the table
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  async function copy(row: InfraSummary, field: string, button: HTMLElement) {
    if (!list || blocked) return;
    const key = row.id + ":" + field;
    if (active !== key) hide();
    const sequence = ++copyRequest.current;
    window.clearTimeout(copyTimer.current);
    setCopied(null);
    setCopyFailed(false);
    let result;
    try {
      result = await bridge.copy({ id: row.id, field, version: list.version });
    } catch {
      result = unavailable();
    }
    if (sequence !== copyRequest.current || !button.isConnected) return;
    if (result.ok && result.value === null) setCopied(key);
    else if (!result.ok && result.error === "conflict") {
      hide();
      setError("conflict");
      return;
    } else setCopyFailed(true);
    copyTimer.current = window.setTimeout(() => {
      setCopied(null);
      setCopyFailed(false);
    }, 2000);
  }
  async function canLeave() {
    hide();
    return (
      !writing &&
      (!dirty ||
        (await requestConfirmDialog(gt`Discard unsaved changes?`, { variant: "destructive" })))
    );
  }
  useBlocker({
    shouldBlockFn: async () => !(await canLeave()),
    enableBeforeUnload: () => dirty || writing,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the desktop's local summaries on entry and explicit refresh
  useEffect(() => {
    if (list || error) return;
    let cancelled = false;
    void bridge
      .list()
      .catch(unavailable)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setList(result.value);
        else setError(result.error);
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, list, error]);
  async function reset(next?: InfraCategory) {
    if (!(await canLeave())) return;
    setDraft(null);
    setQuery(null);
    if (next) {
      setCategory(next);
      setRevision((value) => value + 1);
    } else {
      setList(null);
      setError(null);
    }
  }
  async function write(remove?: InfraSummary) {
    if (
      !list ||
      !editor.current ||
      blocked ||
      (!remove && (!draft || !dirty || emptyNew)) ||
      (remove && draft)
    )
      return;
    hide();
    const version = list.version;
    const patch = draft ? readPatch(draft, editor.current) : {};
    if (!patch) return;
    setWriting(true);
    setError(null);
    const result = await (
      remove
        ? bridge.remove({ version, id: remove.id })
        : bridge.save({
            version,
            ...(draft?.row ? { id: draft.row.id } : {}),
            category,
            patch: adding && category === "server" ? { serverType: "cloud", ...patch } : patch,
          })
    ).catch(unavailable);
    setWriting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDraft(null);
    setList(result.value);
  }
  const columns = INFRA_CREDENTIAL_FIELDS[category];
  const rows = list?.rows.filter((row) => row.category === category) ?? [];
  const shown = rows
    .map((row, i): { row: InfraSummary | null; index: number } => ({ row, index: i + 1 }))
    .filter(({ row, index }) => {
      const appType = row?.category === "feishuApp" ? getCredentialAppType(row) : null;
      const label =
        appType === null
          ? row?.label
          : [
              m(getCredentialAppPlatform(appType)),
              row?.publicFields?.name,
              appType === "business" || appType === "personal" ? m(appTypes[appType]) : "",
            ].join(" ");
      return `${label ?? ""} ${index}`.toLowerCase().includes(query?.trim().toLowerCase() ?? "");
    });
  if (adding) shown.push({ row: null, index: rows.length + 1 });
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron>
        <div className="flex w-full min-w-0 items-center gap-2 [-webkit-app-region:no-drag]">
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Back to chat`}
            title={gt`Back to chat`}
            disabled={writing}
            onClick={() => void back()}
          >
            <ArrowLeftIcon />
          </Button>
          <h1 className="shrink-0 text-base font-semibold tracking-tight">{gt`Credentials`}</h1>
          <span className="flex-1 truncate text-xs text-muted-foreground drag-region">{gt`This Mac`}</span>
          {list && (
            <>
              {draft && (
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Cancel`}
                  disabled={writing}
                  onClick={() => void reset(category)}
                >
                  <XIcon />
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={blocked || !!draft}
                onClick={() => {
                  hide();
                  setQuery(null);
                  setDraft({ row: null, changes: {}, edits: {} });
                }}
              >
                <PlusIcon />
                {gt`Add credential`}
              </Button>
              <Button
                size="sm"
                disabled={blocked || !dirty || emptyNew}
                onClick={() => void write()}
              >{gt`Save`}</Button>
            </>
          )}
        </div>
      </WorkspacePageHeader>
      <section className="mx-auto flex min-h-0 w-full max-w-[1200px] flex-1 flex-col gap-4 overflow-y-auto border-t px-5 py-5">
        <span role="status" className="sr-only">
          {copied ? gt`Copied` : ""}
        </span>
        {copyFailed && (
          <span role="alert" className="text-sm text-destructive">{gt`Could not copy`}</span>
        )}
        {error && error !== "cancelled" && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 text-sm text-destructive"
          >
            {stale
              ? gt`Credentials changed elsewhere. Reload before editing.`
              : gt`Could not access credentials on this Mac.`}
            <Button variant="outline" size="sm" onClick={() => void reset()}>
              {stale ? gt`Reload` : gt`Retry`}
            </Button>
          </div>
        )}
        {!list && !error && <p role="status">{gt`Loading…`}</p>}
        {list && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="flex flex-wrap rounded-lg border p-0.5"
                role="group"
                aria-label={gt`Credentials`}
              >
                {categoryKeys.map((key) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={category === key}
                    disabled={writing}
                    onClick={() => {
                      if (category !== key) void reset(key);
                    }}
                    className="cursor-pointer rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
                  >
                    {m(categories[key])}
                  </button>
                ))}
              </div>
              <div className="ml-auto flex items-center gap-1">
                {query !== null && (
                  <div className="w-40">
                    <Input
                      type="search"
                      autoComplete="off"
                      autoFocus
                      spellCheck={false}
                      disabled={!!draft}
                      value={query}
                      aria-label={gt`Search credentials`}
                      placeholder={gt`Search credentials`}
                      onChange={(event) => {
                        hide();
                        setQuery(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setQuery(null);
                      }}
                    />
                  </div>
                )}
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Search credentials`}
                  disabled={!!draft}
                  onClick={() => {
                    hide();
                    setQuery(query === null ? "" : null);
                  }}
                >
                  {query === null ? <SearchIcon /> : <XIcon />}
                </Button>
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Refresh`}
                  disabled={writing}
                  onClick={() => void reset()}
                >
                  <RefreshCwIcon />
                </Button>
              </div>
            </div>
            <div className="min-h-20 overflow-auto rounded-xl border bg-card">
              <table
                aria-label={m(categories[category])}
                className="w-full table-fixed text-left text-sm"
                style={{ minWidth: columns.length * 150 + 64 }}
              >
                <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-7" />
                    {columns.map((field) => (
                      <th scope="col" key={field} className="px-2.5 py-2.5 font-medium">
                        {m(fields[field])}
                      </th>
                    ))}
                    <th scope="col" className="w-9">
                      <span className="sr-only">{gt`Delete`}</span>
                    </th>
                  </tr>
                </thead>
                <tbody key={category + list.version + revision} ref={editor}>
                  {!shown.length && (
                    <tr>
                      <td colSpan={columns.length + 2} className="p-4 text-muted-foreground">
                        {query ? gt`No matches` : gt`No credentials yet`}
                      </td>
                    </tr>
                  )}
                  {shown.map(({ row, index }) => {
                    const editing = draft && draft.row === row;
                    const entry = editing ? draft : { row, changes: {}, edits: {} };
                    const disabled = blocked || (!!draft && !editing);
                    return (
                      <tr
                        data-editing={!!editing}
                        key={row?.id ?? "new"}
                        ref={row ? undefined : focusNewRow}
                        className="border-t"
                        onFocusCapture={(event) => {
                          const action =
                            event.target.closest<HTMLElement>("[data-credential-field]");
                          if (!action || active !== row?.id + ":" + action.dataset.credentialField)
                            hide();
                        }}
                      >
                        <th
                          scope="row"
                          className="pt-3 text-center align-top text-xs font-normal text-muted-foreground"
                        >
                          {index}
                        </th>
                        <CredentialFields
                          category={category}
                          index={index}
                          draft={entry}
                          change={(next) => {
                            hide();
                            setDraft(
                              !next.row ||
                                Object.keys(next.changes).length ||
                                Object.keys(next.edits).length
                                ? next
                                : null,
                            );
                          }}
                          disabled={disabled}
                          active={active}
                          copied={copied}
                          copy={(field, button) => {
                            if (row) void copy(row, field, button);
                          }}
                          hide={hide}
                          reveal={(field, node) => {
                            if (row)
                              void reveal({ id: row.id, version: list.version }, field, node);
                          }}
                        />
                        <td className="pt-2 align-top">
                          {row && (
                            <Button
                              variant="ghost-destructive"
                              size="icon-sm"
                              aria-label={gt`Delete` + " · " + index}
                              disabled={blocked || !!draft}
                              onClick={() => void write(row)}
                            >
                              <Trash2Icon />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </SidebarInset>
  );
}
