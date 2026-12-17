import {
  INFRA_CREDENTIAL_FIELDS,
  INFRA_PUBLIC_FIELDS,
  type InfraSummary,
  type InfraCategory,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon, Undo2Icon } from "lucide-react";
import { useRef } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { Textarea } from "../ui/textarea";
import {
  appTypes,
  fields,
  getCredentialAppPlatform,
  getCredentialAppType,
  type CredentialField,
} from "./credentialLabels";
import { cn } from "~/lib/utils";

const publicFields = new Set<string>(INFRA_PUBLIC_FIELDS);
const alwaysShowEye = new Set(["password", "appSecret", "apiKey", "sharedKey", "recoveryCodes"]);
const multiline = new Set(["filingDetails", "licensedScope", "recoveryCodes", "path"]);
export type Draft = {
  row: InfraSummary | null;
  changes: Record<string, string>;
  edits: Partial<Record<CredentialField, true>>;
};

export function readPatch(draft: Draft, editor: HTMLElement) {
  const patch = { ...draft.changes };
  for (const field of Object.keys(draft.edits)) {
    const value = editor.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `tr[data-editing=true] [data-replacement="${field}"]`,
    )?.value;
    if (!value) return null;
    patch[field] = value;
  }
  return patch;
}

interface Props {
  category: InfraCategory;
  index: number;
  draft: Draft;
  change: (next: Draft) => void;
  disabled: boolean;
  active: string | null;
  copied: string | null;
  copy: (field: string, button: HTMLElement) => void;
  reveal: (field: string, node: HTMLElement) => void;
  hide: () => void;
}

export function CredentialFields(props: Props) {
  const gt = useGT();
  const m = useMessages();
  const { category, index, draft, change, disabled, hide } = props;
  const row = draft.row;
  const values = row?.publicFields;
  const appType = draft.changes.appType ?? (row ? getCredentialAppType(row) : "");
  const appPrefix =
    category === "feishuApp" && (row || appType) ? m(getCredentialAppPlatform(appType)) : null;
  const appNamePlaceholder =
    appType === "business" || appType === "personal" ? m(appTypes[appType]) : undefined;
  return INFRA_CREDENTIAL_FIELDS[category].map((field) => {
    const name = m(fields[field]);
    const label = `${name} · ${index}`;
    const original =
      values?.[field] ??
      (category === "feishuApp"
        ? field === "appType" && row
          ? getCredentialAppType(row)
          : ""
        : field === "serverType" && !row
          ? "cloud"
          : !values && publicFields.has(field) && field !== "serverType"
            ? (row?.label ?? "")
            : "");
    const masked = !publicFields.has(field) || (!!row?.filledFields.includes(field) && !original);
    const value = draft.changes[field] ?? original;
    const options =
      field === "serverType"
        ? { cloud: gt`Cloud`, local: gt`Local` }
        : field === "appType"
          ? {
              business: m(appTypes.business),
              personal: m(appTypes.personal),
              wechat: m(appTypes.wechat),
            }
          : null;
    const choices = options ? Object.entries(options) : [];
    function update(next: string) {
      const changes = { ...draft.changes };
      if (next === original) delete changes[field];
      else changes[field] = next;
      change({ ...draft, changes });
    }
    return (
      <td key={field} className="p-1.5 align-top">
        {masked ? (
          <PrivateField {...props} field={field} label={label} />
        ) : options ? (
          <Select
            value={value}
            disabled={disabled}
            onValueChange={(next) => {
              if (next !== null) update(next);
            }}
          >
            <SelectTrigger aria-label={label} onFocus={hide}>
              {choices.find(([key]) => key === value)?.[1] ?? gt`Select type`}
            </SelectTrigger>
            <SelectPopup>
              {choices.map(([key, text]) => (
                <SelectItem key={key} value={key}>
                  {text}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            {field === "name" && appPrefix && (
              <span className="shrink-0 text-xs text-muted-foreground">{appPrefix} ·</span>
            )}
            <Input
              aria-label={label}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              placeholder={field === "name" && appPrefix ? appNamePlaceholder : undefined}
              value={value}
              onFocus={hide}
              onChange={(event) => update(event.target.value)}
            />
          </div>
        )}
      </td>
    );
  });
}

function PrivateField({
  field,
  label,
  draft,
  change,
  active,
  reveal,
  copied,
  copy,
  hide,
  disabled,
}: Props & { field: CredentialField; label: string }) {
  const gt = useGT();
  const output = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const filled = draft.row?.filledFields.includes(field);
  const edit = draft.edits[field];
  const key = draft.row?.id + ":" + field;
  const visible = active === key;
  const success = copied === key;
  function update(next = false) {
    const edits = { ...draft.edits };
    if (next) edits[field] = true;
    else delete edits[field];
    change({ ...draft, edits });
  }
  const attrs = {
    "aria-label": label,
    "data-replacement": field,
    disabled,
    "aria-description": edit ? gt`New value` : filled ? gt`Set` : gt`Not set`,
    placeholder: filled ? "••••••" : "",
    title: filled ? gt`Replace ${{ label }}` : gt`New value`,
    autoComplete: "new-password",
    spellCheck: false,
    onFocus: hide,
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => {
      input.current = node;
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update(!!event.target.value),
  };
  return (
    <div
      className="group/cell relative flex min-w-0 items-center gap-0.5"
      onCopy={(event) => {
        if (!visible) event.preventDefault();
      }}
      onCut={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      <span
        ref={output}
        aria-hidden="true"
        className={cn(
          "min-h-9 min-w-0 flex-1 px-1 py-2 font-mono text-xs whitespace-pre-wrap break-all select-text sm:min-h-8",
          !visible && "hidden",
        )}
      />
      {!visible && (
        <div className="min-w-0 flex-1">
          {multiline.has(field) ? (
            <Textarea {...attrs} rows={2} className="[-webkit-text-security:disc]" />
          ) : (
            <Input nativeInput {...attrs} type="password" />
          )}
        </div>
      )}
      {edit ? (
        <Button
          disabled={disabled}
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Undo changes to ${{ label }}`}
          onClick={() => {
            if (input.current) input.current.value = "";
            update();
          }}
        >
          <Undo2Icon />
        </Button>
      ) : (
        filled && (
          <div
            className={cn(
              "flex flex-row-reverse items-center",
              visible ? "mt-1 mr-1 self-start" : "absolute top-1 right-1",
              !visible &&
                !success &&
                !alwaysShowEye.has(field) &&
                "opacity-0 group-focus-within/cell:opacity-100 group-hover/cell:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            <Button
              size="icon-xs"
              disabled={disabled}
              variant="ghost-muted"
              data-credential-action={visible ? undefined : "reveal"}
              data-credential-id={draft.row?.id}
              data-credential-field={field}
              aria-pressed={visible}
              aria-label={visible ? gt`Hide ${{ label }}` : gt`Show ${{ label }}`}
              onClick={() => {
                if (visible) hide();
                else if (output.current) reveal(field, output.current);
              }}
            >
              {visible ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
            <span
              className={cn(
                !visible &&
                  !success &&
                  "opacity-0 group-focus-within/cell:opacity-100 group-hover/cell:opacity-100 pointer-coarse:opacity-100",
              )}
            >
              <Button
                size="icon-xs"
                disabled={disabled}
                variant="ghost-muted"
                title={success ? gt`Copied` : gt`Copy ${{ label }}`}
                aria-label={gt`Copy ${{ label }}`}
                data-credential-action="copy"
                data-credential-id={draft.row?.id}
                data-credential-field={field}
                onClick={(event) => copy(field, event.currentTarget)}
              >
                {success ? <CheckIcon className="text-success" /> : <CopyIcon />}
              </Button>
            </span>
          </div>
        )
      )}
    </div>
  );
}
