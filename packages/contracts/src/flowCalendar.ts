// @effect-diagnostics globalDate:off - Validate Gregorian date-only wire values in UTC.
import * as Schema from "effect/Schema";

const date = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((s) => {
    const ms = Date.parse(s + "T00:00:00Z");
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
  }),
);
const time = Schema.NullOr(Schema.String.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/)));
const id = Schema.String.check(Schema.isUUID());
const fields = {
  title: Schema.NonEmptyString,
  plannedDate: date,
  plannedTime: time,
  plannedEndTime: time,
  category: Schema.NullOr(Schema.Literals(["work", "study", "daily", "health"])),
  isCompleted: Schema.Boolean,
};
const create = Schema.Struct(fields);
export type FlowCalendarFields = typeof create.Type;
export const FlowCalendarTodo = Schema.Struct({ id, ...fields });
export type FlowCalendarTodo = typeof FlowCalendarTodo.Type;
const session = Schema.NonEmptyString;
export const FlowCalendarRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("week"),
    monday: date.check(Schema.makeFilter((s) => new Date(s + "T00:00:00Z").getUTCDay() === 1)),
  }),
  Schema.Struct({ kind: Schema.Literal("create"), session, fields: create }),
  Schema.Struct({
    kind: Schema.Literal("update"),
    session,
    id,
    patch: Schema.Struct({
      title: Schema.optionalKey(fields.title),
      plannedDate: Schema.optionalKey(date),
      plannedTime: Schema.optionalKey(time),
      plannedEndTime: Schema.optionalKey(time),
      category: Schema.optionalKey(fields.category),
      isCompleted: Schema.optionalKey(Schema.Boolean),
    }).check(Schema.makeFilter((p) => Object.keys(p).length > 0)),
  }),
]);
export type FlowCalendarRequest = typeof FlowCalendarRequest.Type;
export const FlowCalendarResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ok"), session, todos: Schema.Array(FlowCalendarTodo) }),
  Schema.Struct({ status: Schema.Literals(["auth", "error", "invalid", "uncertain"]) }),
]);
export type FlowCalendarResult = typeof FlowCalendarResult.Type;
export type FlowCalendarBridge = (request: FlowCalendarRequest) => Promise<FlowCalendarResult>;
