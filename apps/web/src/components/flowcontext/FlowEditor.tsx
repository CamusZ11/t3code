import type {
  FlowCalendarBridge,
  FlowCalendarFields,
  FlowCalendarTodo,
  FlowCalendarResult,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Select, SelectTrigger, SelectPopup, SelectItem } from "../ui/select";
import { changedFields, defaultTimes, minutes } from "./calendar.logic";

export function FlowEditor({
  draft,
  labels,
  bridge,
  onSaving,
  onSaved,
  onCancel,
  reload,
}: {
  draft: { original?: FlowCalendarTodo; fields: FlowCalendarFields; session: string };
  labels: Record<NonNullable<FlowCalendarFields["category"]> | "none", string>;
  bridge: FlowCalendarBridge;
  onSaving: (busy: boolean) => void;
  onSaved: (todo: FlowCalendarTodo) => void;
  onCancel: () => void;
  reload: () => void;
}) {
  const gt = useGT();
  const { original, fields, session } = draft;
  const [title, setTitle] = useState(fields.title);
  const [date, setDate] = useState(fields.plannedDate);
  const [start, setStart] = useState(fields.plannedTime ?? "");
  const [end, setEnd] = useState(fields.plannedEndTime ?? "");
  const [category, setCategory] = useState(fields.category);
  const [complete, setComplete] = useState(fields.isCompleted);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FlowCalendarResult["status"] | null>(null);
  const invalid = !!end && (!start || end <= start);
  const blocked = error === "uncertain" || error === "auth";
  async function save() {
    if (!title.trim() || !date || invalid || busy || blocked) return;
    const next = {
      title: title.trim(),
      plannedDate: date,
      plannedTime: start || null,
      plannedEndTime: end || null,
      category,
      isCompleted: complete,
    };
    const patch = original ? changedFields(original, next) : null;
    if (patch && !Object.keys(patch).length) {
      onCancel();
      return;
    }
    setBusy(true);
    onSaving(true);
    const result = await bridge(
      original && patch
        ? { kind: "update", id: original.id, patch, session }
        : { kind: "create", fields: next, session },
    ).catch(() => ({ status: "uncertain" }) as const);
    onSaving(false);
    setBusy(false);
    if (result.status === "ok" && result.todos[0]) {
      onSaved(result.todos[0]);
      return;
    }
    setError(result.status);
    reload();
  }
  return (
    <form
      className="max-h-[60%] shrink-0 overflow-y-auto border-t bg-muted/30 px-4 py-3 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) {
          if (e.key === "Enter") e.preventDefault();
          return;
        }
        if (e.key === "Escape" && !busy && !e.defaultPrevented) onCancel();
      }}
    >
      <fieldset
        className="grid min-w-0 grid-cols-2 items-end gap-3 @[800px]/week:grid-cols-[minmax(160px,1fr)_155px_125px_125px_150px]"
        disabled={busy}
      >
        <label className="col-span-2 grid min-w-0 gap-1 @[800px]/week:col-span-1">
          {gt`Task name`}
          <Input nativeInput required value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1">
          {gt`Date`}
          <Input
            nativeInput
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          {gt`Start time`}
          <Input
            nativeInput
            type="time"
            value={start}
            onChange={(e) => {
              const next = e.target.value;
              setStart(next);
              if (!next) setEnd("");
              else if (
                !original &&
                (!end || !start || end === defaultTimes(minutes(start)).plannedEndTime)
              )
                setEnd(defaultTimes(minutes(next)).plannedEndTime);
            }}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          {gt`End time`}
          <Input
            nativeInput
            type="time"
            disabled={!start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
        <div className="grid min-w-0 gap-1">
          <span>{gt`Category`}</span>
          <Select<keyof typeof labels>
            value={category ?? "none"}
            onValueChange={(value) => setCategory(value === "none" ? null : value)}
          >
            <SelectTrigger aria-label={gt`Category`} size="sm">
              {labels[category ?? "none"]}
            </SelectTrigger>
            <SelectPopup>
              {(["none", "work", "study", "daily", "health"] as const).map((k) => (
                <SelectItem key={k} value={k}>
                  {labels[k]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <Checkbox checked={complete} disabled={busy} onCheckedChange={setComplete} />
          {gt`Completed`}
        </label>
        <span className="flex-1" />
        {(invalid || error) && (
          <span role="alert" className="text-destructive-foreground">
            {invalid
              ? gt`End time must be after start time.`
              : error === "uncertain"
                ? gt`Save not confirmed. Check the calendar before trying again.`
                : error === "auth"
                  ? gt`Sign in to FlowContext on this Mac, then retry.`
                  : gt`Could not save this task.`}
          </span>
        )}
        <Button
          variant="ghost-muted"
          size="sm"
          disabled={busy}
          onClick={onCancel}
        >{gt`Cancel`}</Button>
        <Button
          type="submit"
          size="sm"
          disabled={busy || invalid || !title.trim() || blocked}
        >{gt`Save`}</Button>
      </div>
    </form>
  );
}
