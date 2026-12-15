import assert from "node:assert/strict";
import test from "node:test";
import { classifyUploadError } from "./uploadErrors.ts";
import {
  IntegrationDisabledError,
  integrationDisabledPayload,
  isIntegrationEnabled,
  isJobEnabled,
} from "./integrations.ts";
import { getUncachableGoogleDriveClient, isReplitGoogleDriveAllowed } from "./gdrive.ts";

test("production jobs stay off unless the flag is explicitly true", () => {
  assert.equal(isJobEnabled("ENABLE_EXCEL_SFTP_CRON", { NODE_ENV: "production" }), false);
  assert.equal(isJobEnabled("ENABLE_EXCEL_SFTP_CRON", { NODE_ENV: "production", ENABLE_EXCEL_SFTP_CRON: "true" }), true);
  assert.equal(isJobEnabled("IMAGEFLOW_UPLOAD_WORKER", { NODE_ENV: "development" }), true);
  assert.equal(isJobEnabled("IMAGEFLOW_UPLOAD_WORKER", { NODE_ENV: "development", IMAGEFLOW_UPLOAD_WORKER: "false" }), false);
  assert.equal(isJobEnabled("ENABLE_UPLOAD_MONITOR", { NODE_ENV: "production", ENABLE_UPLOAD_MONITOR: "0" }), false);
});

test("production integrations enable only when credentials exist", () => {
  assert.equal(isIntegrationEnabled("ENABLE_SHAREPOINT", true, { NODE_ENV: "production" }), true);
  assert.equal(isIntegrationEnabled("ENABLE_SHAREPOINT", false, { NODE_ENV: "production" }), false);
  assert.equal(
    isIntegrationEnabled("ENABLE_SHAREPOINT", true, { NODE_ENV: "production", ENABLE_SHAREPOINT: "false" }),
    false,
  );
  assert.equal(isIntegrationEnabled("ENABLE_SHAREPOINT", false, { NODE_ENV: "development" }), true);
  assert.equal(isIntegrationEnabled("ENABLE_PLATFORM_INGEST", false, { NODE_ENV: "production" }), false);
});

test("disabled integrations return a stable 503 payload and do not crash the upload classifier", () => {
  const err = new IntegrationDisabledError("sharepoint", "SharePoint is disabled");
  assert.equal(err.status, 503);
  assert.equal(err.code, "INTEGRATION_DISABLED");
  assert.deepEqual(integrationDisabledPayload(err.integration, err.message), {
    error: "SharePoint is disabled",
    code: "INTEGRATION_DISABLED",
    integration: "sharepoint",
  });
  assert.equal(classifyUploadError(err), "blocked");
});

test("the Replit Google Drive connector fails closed outside Replit", async () => {
  assert.equal(isReplitGoogleDriveAllowed({ ENABLE_EXCEL_DRIVE_SYNC: "true" }), false);
  assert.equal(isReplitGoogleDriveAllowed({ REPL_ID: "repl", ENABLE_EXCEL_DRIVE_SYNC: "true" }), true);
  assert.equal(isReplitGoogleDriveAllowed({ REPL_ID: "repl", ENABLE_EXCEL_DRIVE_SYNC: "false" }), false);
  const previous = {
    REPL_ID: process.env.REPL_ID,
    REPL_IDENTITY: process.env.REPL_IDENTITY,
    WEB_REPL_RENEWAL: process.env.WEB_REPL_RENEWAL,
    ENABLE_EXCEL_DRIVE_SYNC: process.env.ENABLE_EXCEL_DRIVE_SYNC,
  };
  delete process.env.REPL_ID;
  delete process.env.REPL_IDENTITY;
  delete process.env.WEB_REPL_RENEWAL;
  process.env.ENABLE_EXCEL_DRIVE_SYNC = "true";
  try {
    await assert.rejects(() => getUncachableGoogleDriveClient(), (err: unknown) => {
      assert.ok(err instanceof IntegrationDisabledError);
      assert.equal(err.code, "INTEGRATION_DISABLED");
      assert.equal(err.status, 503);
      assert.match(err.message, /outside Replit/);
      return true;
    });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
