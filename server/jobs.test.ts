import assert from "node:assert/strict";
import test from "node:test";
import { resetSchedulingForTests, runWithAdvisoryLock, stopScheduling } from "./jobs.ts";

const previousUrl = process.env.DATABASE_URL;

test.beforeEach(() => {
  resetSchedulingForTests();
  process.env.DATABASE_URL = "postgresql://imageflow_app:s3cret@127.0.0.1:5432/imageflow";
});

test.after(() => {
  if (previousUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousUrl;
  resetSchedulingForTests();
});

function fakeClient(locked: boolean) {
  const queries: string[] = [];
  let released = false;
  return {
    queries,
    get released() {
      return released;
    },
    client: {
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked }] };
        return { rows: [] };
      },
      release() {
        released = true;
      },
    },
  };
}

test("advisory lock runs the job once and unlocks", async () => {
  const fake = fakeClient(true);
  let ran = false;
  const outcome = await runWithAdvisoryLock("excelSftp", 874203201, async () => {
    ran = true;
  }, async () => fake.client);
  assert.equal(outcome, "ran");
  assert.equal(ran, true);
  assert.equal(fake.released, true);
  assert.ok(fake.queries.some((sql) => sql.includes("pg_advisory_unlock")));
});

test("advisory lock skips when another replica holds it", async () => {
  const fake = fakeClient(false);
  let ran = false;
  const outcome = await runWithAdvisoryLock("uploadWorker", 874203202, async () => {
    ran = true;
  }, async () => fake.client);
  assert.equal(outcome, "skipped");
  assert.equal(ran, false);
  assert.equal(fake.queries.some((sql) => sql.includes("pg_advisory_unlock")), false);
  assert.equal(fake.released, true);
});

test("shutdown skips a later job without taking a connection", async () => {
  await stopScheduling();
  let connected = false;
  const outcome = await runWithAdvisoryLock("excelSftp", 1, async () => {}, async () => {
    connected = true;
    throw new Error("should not connect");
  });
  assert.equal(outcome, "stopped");
  assert.equal(connected, false);
});
