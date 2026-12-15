import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPoolConfig,
  buildSslConfig,
  parsePostgresUrl,
  postgresAuthorityHost,
  postgresTokenScope,
  redactConnectionSecrets,
  isAzureDatabaseHost,
  resolveDatabaseUrl,
  resolveDatabaseUrlSource,
  resolvePgSslMode,
} from "./pgConfig.ts";

const GOV = "postgresql://imageflow_app:s3cret@psql-ace-dev.postgres.database.usgovcloudapi.net:5432/imageflow";

test("DATABASE_URL is the only URL this process reads", () => {
  assert.equal(resolveDatabaseUrlSource({ DATABASE_URL: " postgresql://localhost/db " }), "DATABASE_URL");
  assert.equal(
    resolveDatabaseUrlSource({
      JOBTRACK_DATABASE_URL: "postgresql://localhost/other",
      PRODUCTION_DATABASE_URL: "postgresql://localhost/prod",
    }),
    null,
  );
  assert.equal(resolveDatabaseUrl({ DATABASE_URL: "postgresql://localhost/db" }), "postgresql://localhost/db");
  assert.throws(() => resolveDatabaseUrl({}), /DATABASE_URL must be set/);
});

test("PGSSLMODE require, verify-ca, and verify-full validate certificates", () => {
  for (const mode of ["require", "verify-ca", "verify-full"] as const) {
    const ssl = buildSslConfig(mode, "db.example", {});
    assert.notEqual(ssl, false);
    assert.equal(ssl && typeof ssl === "object" && ssl.rejectUnauthorized, true);
  }
  const verifyCa = buildSslConfig("verify-ca", "db.example", {});
  assert.equal(typeof verifyCa === "object" && verifyCa.checkServerIdentity?.(), undefined);
  const verifyFull = buildSslConfig("verify-full", "db.example", {});
  assert.equal(typeof verifyFull === "object" && verifyFull.servername, "db.example");
  const requireMode = buildSslConfig("require", "db.example", {});
  assert.equal(typeof requireMode === "object" && requireMode.servername, "db.example");
  assert.doesNotThrow(() =>
    buildSslConfig("verify-full", "db.example", {
      NODE_ENV: "production",
      PGSSLROOTCERT: "/no/such/imageflow-ca.pem",
    }),
  );
});

test("unset PGSSLMODE defaults to verify-full only for Azure Database hosts in production", () => {
  assert.equal(isAzureDatabaseHost("psql-ace-dev.postgres.database.usgovcloudapi.net"), true);
  assert.equal(isAzureDatabaseHost("db.postgres.database.windows.net"), true);
  assert.equal(isAzureDatabaseHost("192.2.150.2"), false);
  assert.equal(resolvePgSslMode({ NODE_ENV: "production" }, GOV), "verify-full");
  assert.equal(
    resolvePgSslMode({ NODE_ENV: "production" }, "postgresql://app:s3cret@192.2.150.2:2665/ace_jobtrack_db"),
    "disable",
  );
  assert.equal(
    resolvePgSslMode({ NODE_ENV: "production" }, "postgresql://app:s3cret@db.synology.local:2665/ace"),
    "disable",
  );
  assert.equal(resolvePgSslMode({ NODE_ENV: "development" }, GOV), "disable");
  assert.equal(buildSslConfig("disable", "db.example", { NODE_ENV: "development" }), false);
  assert.equal(
    resolvePgSslMode({}, "postgresql://localhost/db?sslmode=require"),
    "require",
  );
  assert.equal(
    resolvePgSslMode({ PGSSLMODE: "disable" }, "postgresql://localhost/db?sslmode=verify-full"),
    "disable",
  );
  assert.throws(() => resolvePgSslMode({ PGSSLMODE: "prefer" }, GOV), /Unsupported PGSSLMODE/);
});

test("pools receive discrete fields and do not keep the URI password in token mode", () => {
  const before = process.env.AZURE_AUTHORITY_HOST;
  const passwordMode = buildPoolConfig({}, { NODE_ENV: "development", DB_AUTH_MODE: "password", DATABASE_URL: GOV, PGSSLMODE: "disable" });
  assert.equal(passwordMode.host, "psql-ace-dev.postgres.database.usgovcloudapi.net");
  assert.equal(passwordMode.port, 5432);
  assert.equal(passwordMode.user, "imageflow_app");
  assert.equal(passwordMode.database, "imageflow");
  assert.equal(passwordMode.password, "s3cret");
  assert.equal(passwordMode.maxLifetimeSeconds, undefined);
  assert.equal("connectionString" in passwordMode, false);

  const tokenMode = buildPoolConfig(
    {},
    {
      NODE_ENV: "production",
      DB_AUTH_MODE: "azure-identity",
      DATABASE_URL: GOV,
      PGSSLMODE: "verify-full",
      AZURE_POSTGRES_USER: "imageflow-mi",
    },
  );
  assert.equal(tokenMode.user, "imageflow-mi");
  assert.equal(typeof tokenMode.password, "function");
  assert.notEqual(tokenMode.password, "s3cret");
  assert.equal(tokenMode.maxLifetimeSeconds, 45 * 60);
  assert.equal(tokenMode.ssl && typeof tokenMode.ssl === "object" && tokenMode.ssl.rejectUnauthorized, true);
  assert.equal(process.env.AZURE_AUTHORITY_HOST, before);
});

test("government hosts pick the Azure Government token scope and authority", () => {
  const host = "psql-ace-dev.postgres.database.usgovcloudapi.net";
  assert.equal(postgresTokenScope(host, {}), "https://ossrdbms-aad.database.usgovcloudapi.net/.default");
  assert.equal(postgresAuthorityHost(host, {}), "https://login.microsoftonline.us");
  assert.equal(postgresTokenScope("db.postgres.database.windows.net", {}), "https://ossrdbms-aad.database.windows.net/.default");
  assert.equal(postgresAuthorityHost("db.postgres.database.windows.net", {}), "https://login.microsoftonline.com");
  assert.equal(postgresTokenScope(host, { AZURE_POSTGRES_SCOPE: "https://example/.default" }), "https://example/.default");
  assert.equal(
    postgresAuthorityHost(host, { AZURE_AUTHORITY_HOST: "https://login.example.us/" }),
    "https://login.example.us",
  );
});

test("connection errors redact postgres URLs and passwords", () => {
  const redacted = redactConnectionSecrets("failed postgresql://imageflow_app:s3cret@host/db password=s3cret");
  assert.equal(redacted.includes("s3cret"), false);
  assert.match(redacted, /postgresql:\/\/\[redacted\]/);
  assert.match(redacted, /password=\[redacted\]/);
});

test("parsePostgresUrl rejects a non-postgres scheme", () => {
  assert.throws(() => parsePostgresUrl("https://example"), /postgresql/);
});
