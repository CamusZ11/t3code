import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import workflowRunResultPreviews from "./Migrations/131_WorkflowRunResultPreviews.ts";

export const reconcileForkProjectCenter = Effect.fn("reconcileForkProjectCenter")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`SELECT name FROM sqlite_master WHERE name = 'effect_sql_migrations'`;
  if (tables.length === 0) return [];

  const legacyEntry = sql`
    SELECT migration_id FROM effect_sql_migrations
    WHERE migration_id = 131 AND name = 'ProjectionProjectCenter'
      AND migration_id = (SELECT MAX(migration_id) FROM effect_sql_migrations)
  `;
  if ((yield* legacyEntry).length === 0) return [];

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* legacyEntry).length === 0) return [];
      yield* workflowRunResultPreviews;
      yield* sql`
        UPDATE effect_sql_migrations SET name = 'WorkflowRunResultPreviews'
        WHERE migration_id = 131 AND name = 'ProjectionProjectCenter'
      `;
      return [[131, "WorkflowRunResultPreviews"]] as const;
    }),
  );
});

export const hasForkProjectCenter = Effect.fn("hasForkProjectCenter")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql`
    SELECT name FROM pragma_table_info('projection_projects') WHERE name = 'project_center_json'
  `;
  return columns.length > 0;
});

export const ensureForkProjectCenter = Effect.fn("ensureForkProjectCenter")(function* () {
  if (yield* hasForkProjectCenter()) return false;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (yield* hasForkProjectCenter()) return false;
      yield* sql`ALTER TABLE projection_projects ADD COLUMN project_center_json TEXT`;
      return true;
    }),
  );
});
