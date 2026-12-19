/**
 * Apply the existing ImageFlow startup DDL outside the web process.
 * Does not DROP, TRUNCATE, or DELETE. Does not run against a database unless
 * DATABASE_URL is set by the operator.
 *
 * Usage: npm run db:deploy
 */
import { loadEnvFile } from "../server/env";

loadEnvFile();
process.env.RUN_STARTUP_DDL = "true";

const { isDatabaseConfigured, getPool } = await import("../server/db");
const { ensureUploadHistoryTable, ensureUploadJobsTable } = await import("../server/db");
const { ensureCustomWorkOrdersTable } = await import("../server/customWorkOrders");
const { ensurePartOverridesTable } = await import("../server/partOverrides");
const { ensureMigrationTables } = await import("../server/driveMigration");
const { ensureExcelImportsTable } = await import("../server/excelImports");
const { closeAllPools, redactConnectionSecrets } = await import("../server/pgConfig");
const { applyPgTrgm, findMissingObjects, REQUIRED_OBJECTS } = await import("../server/schemaBootstrap");

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.error("[db:deploy] DATABASE_URL is not set");
    process.exit(1);
  }

  console.log("[db:deploy] applying ImageFlow startup DDL");
  await ensureUploadJobsTable();
  await ensureUploadHistoryTable();
  await ensureCustomWorkOrdersTable();
  await ensurePartOverridesTable();
  await ensureMigrationTables();
  await ensureExcelImportsTable();

  const pool = getPool();
  await applyPgTrgm((sql) => pool.query(sql));

  const client = await pool.connect();
  try {
    const missing = await findMissingObjects(client, REQUIRED_OBJECTS);
    if (missing.length) {
      throw new Error(`missing required objects: ${missing.join(", ")}`);
    }
  } finally {
    client.release();
  }
  console.log("[db:deploy] required objects are present");
}

try {
  await main();
  await closeAllPools();
  process.exit(0);
} catch (err) {
  console.error(
    "[db:deploy] failed",
    redactConnectionSecrets(err instanceof Error ? err.message : String(err)),
  );
  try {
    await closeAllPools();
  } catch {
    /* already failing */
  }
  process.exit(1);
}
