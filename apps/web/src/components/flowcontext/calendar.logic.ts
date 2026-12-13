import type { FlowCalendarFields, FlowCalendarTodo } from "@t3tools/contracts";
export const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (n: number) => pad(Math.floor(n / 60)) + ":" + pad(n % 60);
export const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export function dateKey(d: Date) {
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}
export function offset(date: string, n: number) {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + n);
  return dateKey(d);
}
export function weekDates(date: string) {
  const index = (new Date(date + "T12:00:00").getDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => offset(date, i - index));
}
export function slotAt(ratio: number, first: number, last: number) {
  return Math.max(
    first * 60,
    Math.min(last * 60 - 15, first * 60 + Math.round(ratio * (last - first) * 4) * 15),
  );
}
export function defaultTimes(start: number) {
  return { plannedTime: clock(start), plannedEndTime: clock(Math.min(1439, start + 60)) };
}
export function changedFields(
  before: FlowCalendarTodo,
  after: FlowCalendarFields,
): Partial<FlowCalendarFields> {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => before[key as keyof FlowCalendarFields] !== value,
    ),
  );
}
export function layout(todos: readonly FlowCalendarTodo[]) {
  const timed = todos
    .flatMap((todo) => {
      if (!todo.plannedTime) return [];
      const start = minutes(todo.plannedTime);
      const end = todo.plannedEndTime ? minutes(todo.plannedEndTime) : start + 30;
      return [{ todo, start, end: Math.min(1440, Math.max(start + 1, end)), lane: 0, lanes: 1 }];
    })
    .sort((a, b) => a.start - b.start);
  let ends: number[] = [],
    group = 0;
  for (const [i, block] of timed.entries()) {
    if (ends.every((end) => end <= block.start)) {
      ends = [];
      group = i;
    }
    let lane = ends.findIndex((end) => end <= block.start);
    if (lane < 0) lane = ends.length;
    block.lane = lane;
    ends[lane] = block.end;
    for (let j = group; j <= i; j++) timed[j]!.lanes = ends.length;
  }
  return timed;
}
