/**
 * Startup DDL inventory and the production gate around it.
 *
 * There is no checked-in migrations directory. The statements below are the
 * CREATE TABLE / ALTER TABLE / CREATE INDEX statements the process already
 * runs the first time each feature is used. CREATE EXTENSION is not part of
 * that path. pg_trgm is unused by ImageFlow queries; ENABLE_PG_TRGM still
 * exists so a deploy can refuse the extension instead of inventing indexes.
 */
import { redactConnectionSecrets } from "./pgConfig";

export type RequiredObject =
  | { kind: "table"; name: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "index"; name: string };

export const UPLOAD_JOBS_OBJECTS: RequiredObject[] = [
  { kind: "table", name: "imageflow_upload_jobs" },
  { kind: "column", table: "imageflow_upload_jobs", column: "sharepoint_item_id" },
  { kind: "index", name: "imageflow_upload_jobs_status_next_idx" },
  { kind: "index", name: "imageflow_upload_jobs_user_idx" },
];

export const UPLOAD_HISTORY_OBJECTS: RequiredObject[] = [
  { kind: "table", name: "imageflow_upload_history" },
  { kind: "index", name: "imageflow_upload_history_uploaded_at_idx" },
  { kind: "index", name: "imageflow_upload_history_user_id_idx" },
];

export const CUSTOM_WORK_ORDER_OBJECTS: RequiredObject[] = [
  { kind: "table", name: "imageflow_custom_work_orders" },
];

export const PART_OVERRIDE_OBJECTS: RequiredObject[] = [
  { kind: "table", name: "imageflow_part_overrides" },
];

export const DRIVE_MIGRATION_OBJECTS: RequiredObject[] = [
  { kind: "table", name: "imageflow_drive_migration_runs" },
  { kind: "table", name: "imageflow_drive_migration_items" },
  { kind: "index", name: "imageflow_drive_migration_items_claim_idx" },
];

export const EXCEL_IMPORT_OBJECTS: RequiredObject[] = [
  { kind: "table", name: "imageflow_excel_imports" },
  { kind: "index", name: "imageflow_excel_imports_imported_at_idx" },
];

export const REQUIRED_OBJECTS: RequiredObject[] = [
  ...UPLOAD_JOBS_OBJECTS,
  ...UPLOAD_HISTORY_OBJECTS,
  ...CUSTOM_WORK_ORDER_OBJECTS,
  ...PART_OVERRIDE_OBJECTS,
  ...DRIVE_MIGRATION_OBJECTS,
  ...EXCEL_IMPORT_OBJECTS,
];

/** This application does not query pg_trgm and does not define trigram indexes. */
export const TRIGRAM_INDEX_STATEMENTS: readonly string[] = [];

export const PG_TRGM_DISABLED_LOG =
  "[DB] ImageFlow search remains functional. Trigram indexes were not created. Contains and fuzzy searches may be slower.";

export class SchemaValidationError extends Error {
  readonly status = 503;

  constructor(readonly missing: string[]) {
    super(`Missing required database objects: ${missing.join(", ")}`);
    this.name = "SchemaValidationError";
  }
}

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null }>;
};

function explicitTrue(value: string | undefined): boolean {
  const raw = (value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function explicitFalse(value: string | undefined): boolean {
  const raw = (value ?? "").trim().toLowerCase();
  return raw === "0" || raw === "false" || raw === "no" || raw === "off";
}

/**
 * Unset is true outside production, matching the previous development behavior
 * where the first request created these tables. Unset is false in production.
 */
export function startupDdlEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (explicitTrue(env.RUN_STARTUP_DDL)) return true;
  if (explicitFalse(env.RUN_STARTUP_DDL)) return false;
  return (env.NODE_ENV || "").trim() !== "production";
}

/** Default false in every environment, including production. */
export function pgTrgmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return explicitTrue(env.ENABLE_PG_TRGM);
}

export function formatRequiredObject(obj: RequiredObject): string {
  if (obj.kind === "table") return `table ${obj.name}`;
  if (obj.kind === "column") return `column ${obj.table}.${obj.column}`;
  return `index ${obj.name}`;
}

export async function findMissingObjects(client: Queryable, objects: RequiredObject[]): Promise<string[]> {
  const missing: string[] = [];
  for (const obj of objects) {
    if (obj.kind === "table") {
      const res = await client.query(
        `SELECT 1
           FROM pg_catalog.pg_class c
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relname = $1
            AND c.relkind = 'r'
            AND n.nspname = ANY (current_schemas(false))
          LIMIT 1`,
        [obj.name],
      );
      if (!res.rowCount) missing.push(formatRequiredObject(obj));
    } else if (obj.kind === "column") {
      const res = await client.query(
        `SELECT 1
           FROM information_schema.columns
          WHERE table_name = $1
            AND column_name = $2
            AND table_schema = ANY (current_schemas(false))
          LIMIT 1`,
        [obj.table, obj.column],
      );
      if (!res.rowCount) missing.push(formatRequiredObject(obj));
    } else {
      const res = await client.query(
        `SELECT 1
           FROM pg_catalog.pg_class c
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relname = $1
            AND c.relkind = 'i'
            AND n.nspname = ANY (current_schemas(false))
          LIMIT 1`,
        [obj.name],
      );
      if (!res.rowCount) missing.push(formatRequiredObject(obj));
    }
  }
  return missing;
}

export async function assertObjects(client: Queryable, objects: RequiredObject[]): Promise<void> {
  const missing = await findMissingObjects(client, objects);
  if (missing.length) throw new SchemaValidationError(missing);
}

export function pgTrgmFailureMessage(detail: string): string {
  return `ENABLE_PG_TRGM=true but pg_trgm is unavailable, not allowlisted, or permission was denied (${detail}). Trigram indexes were not created.`;
}

export async function applyPgTrgm(
  query: (sql: string) => Promise<unknown>,
  env: NodeJS.ProcessEnv = process.env,
  log: (message: string) => void = console.log,
): Promise<void> {
  if (!pgTrgmEnabled(env)) {
    log(PG_TRGM_DISABLED_LOG);
    return;
  }
  try {
    await query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
  } catch (err) {
    const detail = redactConnectionSecrets(err instanceof Error ? err.message : String(err));
    throw new Error(pgTrgmFailureMessage(detail));
  }
  for (const statement of TRIGRAM_INDEX_STATEMENTS) {
    await query(statement);
  }
}

export function logSchemaMode(env: NodeJS.ProcessEnv = process.env, log: (message: string) => void = console.log): void {
  if (startupDdlEnabled(env)) {
    log("[DB] RUN_STARTUP_DDL is enabled. Schema changes run on first use of each ImageFlow table.");
  } else {
    log(
      "[DB] RUN_STARTUP_DDL is not enabled. Startup validates required objects and does not change schema. Apply schema with npm run db:deploy.",
    );
  }
  if (!pgTrgmEnabled(env)) {
    log(PG_TRGM_DISABLED_LOG);
    return;
  }
  if (!startupDdlEnabled(env)) {
    log("[DB] ENABLE_PG_TRGM=true. Process startup will not create pg_trgm. npm run db:deploy applies it.");
    return;
  }
  log(
    "[DB] ENABLE_PG_TRGM=true. pg_trgm is applied by npm run db:deploy. This application defines no trigram indexes.",
  );
}
