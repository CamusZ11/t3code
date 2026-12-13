import { expect, it } from "vite-plus/test";
import { weekDates, layout, slotAt, changedFields, defaultTimes } from "./calendar.logic";
const draft = {
  title: "Plan",
  plannedDate: "2027-01-01",
  plannedTime: "10:00",
  plannedEndTime: null,
  category: null,
  isCompleted: false,
};
it("uses Monday through Sunday across years", () => {
  expect(weekDates("2027-01-03")).toEqual([
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
  ]);
});
it("keeps visual overlaps in separate lanes, then reclaims full width", () => {
  const items = ["10:00", "10:15", "12:00"].map((plannedTime, i) => ({
    ...draft,
    plannedTime,
    id: String(i),
  }));
  expect(layout(items).map((x) => [x.lane, x.lanes])).toEqual([
    [0, 2],
    [1, 2],
    [0, 1],
  ]);
});
it("rounds slots to quarters and limits new tasks to the same day", () => {
  expect(slotAt(0.075, 7, 23)).toBe(495);
  expect(defaultTimes(1425)).toEqual({ plannedTime: "23:45", plannedEndTime: "23:59" });
});
it("only patches changed calendar fields, including explicit nulls", () => {
  expect(
    changedFields(
      { ...draft, id: "id" },
      { ...draft, plannedTime: null, plannedDate: "2027-01-02" },
    ),
  ).toEqual({ plannedTime: null, plannedDate: "2027-01-02" });
});
it("keeps adjacent quarter-hour tasks in the same lane", () => {
  const rows = ["10:00", "10:15"].map((plannedTime, i) => ({
    ...draft,
    plannedTime,
    plannedEndTime: i === 0 ? "10:15" : "10:30",
    id: String(i),
  }));
  expect(layout(rows).map((x) => [x.end - x.start, x.lanes])).toEqual([
    [15, 1],
    [15, 1],
  ]);
});
