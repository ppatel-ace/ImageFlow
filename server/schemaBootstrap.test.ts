import assert from "node:assert/strict";
import test from "node:test";
import {
  PG_TRGM_DISABLED_LOG,
  REQUIRED_OBJECTS,
  TRIGRAM_INDEX_STATEMENTS,
  applyPgTrgm,
  findMissingObjects,
  pgTrgmEnabled,
  startupDdlEnabled,
} from "./schemaBootstrap.ts";

test("ENABLE_PG_TRGM defaults off and startup DDL follows the environment", () => {
  assert.equal(pgTrgmEnabled({}), false);
  assert.equal(pgTrgmEnabled({ ENABLE_PG_TRGM: "false", NODE_ENV: "production" }), false);
  assert.equal(pgTrgmEnabled({ ENABLE_PG_TRGM: "true" }), true);
  assert.equal(startupDdlEnabled({ NODE_ENV: "production" }), false);
  assert.equal(startupDdlEnabled({ NODE_ENV: "development" }), true);
  assert.equal(startupDdlEnabled({ NODE_ENV: "production", RUN_STARTUP_DDL: "true" }), true);
  assert.equal(startupDdlEnabled({ NODE_ENV: "development", RUN_STARTUP_DDL: "false" }), false);
  assert.equal(TRIGRAM_INDEX_STATEMENTS.length, 0);
  assert.equal(REQUIRED_OBJECTS.some((obj) => JSON.stringify(obj).includes("pg_trgm")), false);
});

test("ENABLE_PG_TRGM disabled does not create the extension", async () => {
  const queries: string[] = [];
  const logs: string[] = [];
  await applyPgTrgm(
    async (sql) => {
      queries.push(sql);
    },
    { ENABLE_PG_TRGM: "false" },
    (message) => logs.push(message),
  );
  assert.deepEqual(queries, []);
  assert.equal(logs.join("\n"), PG_TRGM_DISABLED_LOG);
  assert.match(logs[0], /search remains functional/);
  assert.match(logs[0], /Trigram indexes were not created/);
  assert.match(logs[0], /may be slower/);
});

test("ENABLE_PG_TRGM true fails closed and does not create indexes", async () => {
  const queries: string[] = [];
  await assert.rejects(
    () =>
      applyPgTrgm(async (sql) => {
        queries.push(sql);
        throw new Error("extension pg_trgm is not allowlisted password=secret");
      }, { ENABLE_PG_TRGM: "true" }),
    (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      assert.match(message, /not allowlisted/);
      assert.match(message, /permission was denied|unavailable/);
      assert.match(message, /Trigram indexes were not created/);
      assert.equal(message.includes("secret"), false);
      return true;
    },
  );
  assert.deepEqual(queries, ["CREATE EXTENSION IF NOT EXISTS pg_trgm"]);
});

test("findMissingObjects reports precise names and ignores absent optional extensions", async () => {
  const seen: string[] = [];
  const missing = await findMissingObjects(
    {
      async query(sql: string, params?: unknown[]) {
        seen.push(`${params?.[0] ?? ""}`);
        if (params?.[0] === "imageflow_upload_jobs" && !sql.includes("column_name")) {
          return { rowCount: 0 };
        }
        return { rowCount: 1 };
      },
    },
    REQUIRED_OBJECTS,
  );
  assert.deepEqual(missing, ["table imageflow_upload_jobs"]);
  assert.equal(seen.some((name) => name.includes("pg_trgm")), false);
});
