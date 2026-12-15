import assert from "node:assert/strict";
import test from "node:test";
import { evaluateReadiness } from "./health.ts";

test("readiness fails when the database is unavailable and redacts secrets", async () => {
  const body = await evaluateReadiness({
    configured: true,
    select1: async () => {
      throw new Error("connect ECONNREFUSED postgresql://imageflow_app:s3cret@host/db password=s3cret");
    },
    missingObjects: async () => {
      throw new Error("should not inspect objects");
    },
  });
  assert.equal(body.status, "unavailable");
  assert.equal(body.checks.database, "fail");
  assert.equal(body.checks.objects, "skipped");
  assert.equal(body.checks.session, "not_used");
  assert.equal(body.error?.includes("s3cret"), false);
  assert.match(body.error || "", /postgresql:\/\/\[redacted\]/);
});

test("readiness succeeds when pg_trgm and trigram indexes are absent", async () => {
  const body = await evaluateReadiness({
    configured: true,
    select1: async () => {},
    missingObjects: async () => [],
  });
  assert.equal(body.status, "ok");
  assert.deepEqual(body.checks, { database: "ok", objects: "ok", session: "not_used" });
  assert.deepEqual(body.missing, []);
});

test("readiness names missing required objects", async () => {
  const body = await evaluateReadiness({
    configured: true,
    select1: async () => {},
    missingObjects: async () => ["table imageflow_upload_history", "index imageflow_upload_jobs_user_idx"],
  });
  assert.equal(body.status, "unavailable");
  assert.equal(body.checks.objects, "fail");
  assert.deepEqual(body.missing, ["table imageflow_upload_history", "index imageflow_upload_jobs_user_idx"]);
});

test("readiness fails when DATABASE_URL is not set", async () => {
  const body = await evaluateReadiness({
    configured: false,
    select1: async () => {
      throw new Error("should not connect");
    },
    missingObjects: async () => [],
  });
  assert.equal(body.status, "unavailable");
  assert.match(body.error || "", /DATABASE_URL is not set/);
});
