import type {
  FlowCalendarBridge,
  FlowCalendarFields,
  FlowCalendarResult,
  FlowCalendarTodo,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import {
  ArrowLeftIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { cn } from "~/lib/utils";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { SidebarInset } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";
import { clock, dateKey, defaultTimes, layout, offset, slotAt, weekDates } from "./calendar.logic";
import { FlowEditor } from "./FlowEditor";

const colors = {
  work: "border-blue-400 bg-blue-100 text-blue-950 dark:bg-blue-950 dark:text-blue-100",
  study: "border-amber-400 bg-orange-100 text-orange-950 dark:bg-orange-950 dark:text-orange-100",
  daily: "border-violet-400 bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100",
  health: "border-teal-500 bg-teal-100 text-teal-950 dark:bg-teal-950 dark:text-teal-100",
  none: "border-zinc-400 bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100",
};
type Draft = { original?: FlowCalendarTodo; fields: FlowCalendarFields; session: string };
type Snapshot = Extract<FlowCalendarResult, { status: "ok" }>;
const grid = "grid grid-cols-[54px_repeat(7,minmax(0,1fr))]";
export function FlowCalendarPage() {
  const back = useNavigateToMainApp();
  const gt = useGT();
  const bridge = window.desktopBridge?.flowCalendar;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron>
        <CalendarDaysIcon className="size-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">FlowContext</span>
        <h1 className="flex-1 text-sm font-medium">{gt`Week calendar`}</h1>
        <div className="[-webkit-app-region:no-drag]">
          <Button size="sm" variant="ghost-muted" onClick={() => void back()}>
            <ArrowLeftIcon />
            {gt`Back to chat`}
          </Button>
        </div>
      </WorkspacePageHeader>
      {bridge ? (
        <FlowWeek bridge={bridge} />
      ) : (
        <p className="m-auto text-sm">{gt`Open this calendar in T3 Code on your Mac.`}</p>
      )}
    </SidebarInset>
  );
}
export function FlowWeek({ bridge }: { bridge: FlowCalendarBridge }) {
  const now = new Date(useNowMinute() + ":00Z");
  const today = dateKey(now);
  const [selection, setSelection] = useState<string | null>(null);
  const selected = selection ?? today;
  const monday = weekDates(selected)[0]!;
  return (
    <Week
      key={monday}
      monday={monday}
      bridge={bridge}
      selected={selected}
      choose={setSelection}
      today={today}
      current={now.getHours() * 60 + now.getMinutes()}
    />
  );
}
function Week({
  bridge,
  monday,
  selected,
  choose,
  today,
  current,
}: {
  bridge: FlowCalendarBridge;
  monday: string;
  selected: string;
  choose: (date: string | null) => void;
  today: string;
  current: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const labels = {
    work: gt`Work`,
    study: gt`Study`,
    daily: gt`Daily life`,
    health: gt`Health`,
    none: gt`Uncategorized`,
  };
  const days = weekDates(monday);
  const [data, setData] = useState<Snapshot | null>(null);
  const [failure, setFailure] = useState<"auth" | "error" | null>(null);
  const [loaded, setLoaded] = useState(-1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [revision, refresh] = useState(0);
  const pending = revision !== loaded;
  const load = () => refresh((x) => x + 1);
  useLiveRefresh(load, {
    enabled: !draft && !pending && !failure,
    intervalMs: 60000,
    key: "flowcontext:" + monday,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize a single Monday-to-Sunday snapshot with the desktop session.
  useEffect(() => {
    let active = true;
    void bridge({ kind: "week", monday })
      .catch(() => ({ status: "error" }) as const)
      .then((result) => {
        if (!active) return;
        setLoaded(revision);
        if (result.status === "ok") {
          setData(result);
          setFailure(null);
        } else {
          setData(null);
          setFailure(result.status === "auth" ? "auth" : "error");
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, monday, revision]);
  const todos = data?.todos ?? [];
  const columns = days.map((date) => {
    const items = todos.filter((todo) => todo.plannedDate === date);
    return { date, untimed: items.filter((t) => !t.plannedTime), blocks: layout(items) };
  });
  const blocks = columns.flatMap((x) => x.blocks);
  const first = Math.min(7, ...blocks.map((x) => Math.floor(x.start / 60)));
  const last = Math.max(23, ...blocks.map((x) => Math.ceil(x.end / 60)));
  const hours = last - first;
  const hourHeight = blocks.some((b) => b.end - b.start < 30) ? 64 : 32;
  const percent = (minutes: number) => (minutes / (hours * 60)) * 100 + "%";
  const hourLabels = Array.from({ length: hours - 1 }, (_, i) => i + 1);
  const hasUntimed = columns.some((day) => day.untimed.length > 0);
  const range = new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    day: "numeric",
  }).formatRange(new Date(monday + "T12:00:00"), new Date(days[6]! + "T12:00:00"));
  function start(date: string, at: number) {
    if (!data || saving) return;
    setDraft({
      session: data.session,
      fields: {
        title: "",
        plannedDate: date,
        ...defaultTimes(at),
        category: null,
        isCompleted: false,
      },
    });
  }
  function done(item: FlowCalendarTodo) {
    setDraft(null);
    if (!days.includes(item.plannedDate)) {
      choose(item.plannedDate);
      return;
    }
    choose(item.plannedDate);
    setData((old) =>
      old ? { ...old, todos: [...old.todos.filter((t) => t.id !== item.id), item] } : null,
    );
    load();
  }
  function card(todo: FlowCalendarTodo, style?: React.CSSProperties) {
    const time = [todo.plannedTime, todo.plannedEndTime].filter(Boolean).join(" – ");
    const label = [
      time,
      todo.title,
      labels[todo.category ?? "none"],
      todo.isCompleted ? gt`Completed` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <SharedTooltipTrigger
        key={todo.id}
        label={label}
        render={
          <button
            type="button"
            aria-label={label}
            disabled={!data || !!draft}
            className={cn(
              "flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-md border-l-2 px-1.5 text-left text-xs leading-4 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              colors[todo.category ?? "none"],
              style ? "[container-type:size] absolute min-h-4 justify-start" : "my-0.5 w-full py-1",
              todo.isCompleted && "opacity-60 line-through",
            )}
            style={style}
            onClick={() => {
              if (data) setDraft({ session: data.session, original: todo, fields: todo });
            }}
          />
        }
      >
        <span className="w-full shrink-0 truncate font-medium [@container(height>=26px)]:mt-1">
          {todo.title}
        </span>
        {time && (
          <span className="hidden w-full truncate text-2xs [@container(height>=40px)]:block">
            {time}
          </span>
        )}
      </SharedTooltipTrigger>
    );
  }
  return (
    <div className="@container/week flex min-h-0 flex-1 flex-col border-t border-border/60 tabular-nums">
      <div className="flex shrink-0 items-center gap-1 px-4 py-3">
        <h2 className="mr-auto truncate text-base font-semibold tracking-tight @[720px]/week:text-xl">
          {range}
        </h2>
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt`Refresh`}
          disabled={pending || saving}
          onClick={load}
        >
          <RefreshCwIcon />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!!draft}
          onClick={() => choose(null)}
        >{gt`Today`}</Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!!draft}
          aria-label={gt`Previous week`}
          onClick={() => choose(offset(selected, -7))}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!!draft}
          aria-label={gt`Next week`}
          onClick={() => choose(offset(selected, 7))}
        >
          <ChevronRightIcon />
        </Button>
        <Button
          size="sm"
          aria-label={gt`New task`}
          disabled={!data || !!draft}
          onClick={() => start(selected, 540)}
        >
          <PlusIcon />
          <span className="hidden @[560px]/week:inline">{gt`New task`}</span>
        </Button>
      </div>
      {!data ? (
        <div
          className="m-auto flex flex-col items-center gap-3 text-sm text-muted-foreground"
          role="status"
        >
          {pending
            ? gt`Loading calendar…`
            : failure === "auth"
              ? gt`Sign in to FlowContext on this Mac, then retry.`
              : gt`Could not load the full week.`}
          {!pending && <Button variant="outline" size="sm" onClick={load}>{gt`Retry`}</Button>}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain pr-3">
          <div className="flex h-full min-w-[650px] flex-col">
            <div className={cn(grid, "sticky top-0 z-10 shrink-0 border-b bg-background")}>
              <div className="sticky left-0 z-10 bg-background" />
              {days.map((date) => (
                <button
                  key={date}
                  type="button"
                  aria-pressed={date === selected}
                  aria-label={date}
                  aria-current={date === today ? "date" : undefined}
                  disabled={!!draft}
                  onClick={() => choose(date)}
                  className="flex h-12 cursor-pointer items-center justify-center gap-1 text-xs text-muted-foreground hover:bg-accent"
                >
                  {new Intl.DateTimeFormat(locale, { weekday: "short" }).format(
                    new Date(date + "T12:00:00"),
                  )}
                  <span
                    className={cn(
                      "grid size-7 place-items-center rounded-full text-base font-medium text-foreground",
                      date === today && "text-primary",
                      date === selected && "bg-primary text-primary-foreground",
                    )}
                  >
                    {Number(date.slice(8))}
                  </span>
                </button>
              ))}
            </div>
            {hasUntimed && (
              <div className={cn(grid, "max-h-32 shrink-0 overflow-y-auto border-b py-1")}>
                <span className="sticky left-0 z-10 bg-background px-1 pt-1 text-center text-2xs text-muted-foreground">{gt`Untimed`}</span>
                {columns.map((day) => (
                  <div className="min-w-0 px-0.5" key={day.date}>
                    {day.untimed.map((item) => card(item))}
                  </div>
                ))}
              </div>
            )}
            <div className={cn(grid, "flex-1")} style={{ minHeight: hours * hourHeight }}>
              <div className="sticky left-0 z-[3] bg-background text-right text-2xs text-muted-foreground">
                {hourLabels.map((n) => (
                  <span
                    key={n}
                    className="absolute right-2 -translate-y-1/2"
                    style={{ top: percent(n * 60) }}
                  >
                    {clock((first + n) * 60)}
                  </span>
                ))}
              </div>
              {columns.map(({ date, blocks: items }, i) => (
                <div
                  key={date}
                  data-day={date}
                  className={cn(
                    "relative border-l border-border/60",
                    i >= 5 && "bg-muted/40",
                    date === selected && "bg-primary/[0.045]",
                  )}
                >
                  <button
                    type="button"
                    aria-label={gt`New task` + " " + date}
                    disabled={!!draft}
                    className="absolute inset-0 w-full cursor-crosshair focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={(e) => {
                      const bounds = e.currentTarget.getBoundingClientRect();
                      start(
                        date,
                        e.detail === 0
                          ? 540
                          : slotAt((e.clientY - bounds.top) / bounds.height, first, last),
                      );
                    }}
                  >
                    {hourLabels.map((n) => (
                      <span
                        key={n}
                        className="pointer-events-none absolute inset-x-0 border-t border-border/70"
                        style={{ top: percent(n * 60) }}
                      />
                    ))}
                  </button>
                  {date === today && current >= first * 60 && current < last * 60 && (
                    <div
                      className="pointer-events-none absolute inset-x-0 h-px bg-destructive before:absolute before:-top-0.5 before:-left-0.5 before:size-1.5 before:rounded-full before:bg-destructive"
                      style={{ top: percent(current - first * 60) }}
                    />
                  )}
                  {items.map((b) =>
                    card(b.todo, {
                      top: "min(" + percent(b.start - first * 60) + ", calc(100% - 16px))",
                      height: "calc(" + percent(b.end - b.start) + " - 2px)",
                      left: "calc(" + (b.lane / b.lanes) * 100 + "% + 3px)",
                      width: "calc(" + 100 / b.lanes + "% - 5px)",
                    }),
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {draft ? (
        <FlowEditor
          key={draft.original?.id ?? "new"}
          draft={draft}
          labels={labels}
          bridge={bridge}
          onSaving={setSaving}
          onSaved={done}
          onCancel={() => setDraft(null)}
          reload={load}
        />
      ) : (
        <div className="flex shrink-0 flex-wrap items-center gap-4 border-t px-4 py-2.5 text-xs text-muted-foreground">
          {(["work", "study", "daily", "health"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <i className={cn("size-2 rounded-sm border-l-8", colors[k])} />
              {labels[k]}
            </span>
          ))}
          <span className="ml-auto">
            {clock(first * 60)} – {clock(last * 60)}
          </span>
        </div>
      )}
    </div>
  );
}
