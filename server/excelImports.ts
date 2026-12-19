/**
 * Manual work-order Excel imports (admin uploads) — one audit row per attempt.
 * When DATABASE_URL is unset the import itself still works; only the audit row
 * is skipped, matching recordUploadHistory.
 */
import { randomUUID } from "crypto";
import { desc } from "drizzle-orm";
import { excelImports, type ExcelImportRow } from "../shared/schema";
import { getDb, getPool, isDatabaseConfigured } from "./db";
import { assertObjects, EXCEL_IMPORT_OBJECTS, startupDdlEnabled } from "./schemaBootstrap";

export type ExcelImportDto = {
  id: string;
  importedAt: string;
  fileName: string;
  sizeBytes: number;
  rowsProcessed: number;
  success: boolean;
  error: string | null;
  userId: string;
  userEmail: string;
  userName: string;
};

export type NewExcelImport = {
  fileName: string;
  sizeBytes: number;
  rowsProcessed: number;
  success: boolean;
  error?: string | null;
  userId: string;
  userEmail: string;
  userName: string;
};

let ensurePromise: Promise<void> | null = null;

/** Create imageflow_excel_imports under an advisory lock; idempotent. */
export async function ensureExcelImportsTable(): Promise<void> {
  if (!isDatabaseConfigured()) return;
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const client = await getPool().connect();
      try {
        if (!startupDdlEnabled()) {
          await assertObjects(client, EXCEL_IMPORT_OBJECTS);
          return;
        }
        await client.query("SELECT pg_advisory_lock($1)", [874203155]);
        try {
          await client.query(`
            CREATE TABLE IF NOT EXISTS imageflow_excel_imports (
              id text PRIMARY KEY,
              imported_at timestamptz NOT NULL DEFAULT now(),
              file_name text NOT NULL,
              size_bytes integer NOT NULL DEFAULT 0,
              rows_processed integer NOT NULL DEFAULT 0,
              success boolean NOT NULL DEFAULT false,
              error text,
              user_id text NOT NULL,
              user_email text NOT NULL,
              user_name text NOT NULL
            );
            CREATE INDEX IF NOT EXISTS imageflow_excel_imports_imported_at_idx
              ON imageflow_excel_imports (imported_at DESC);
          `);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [874203155]);
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  await ensurePromise;
}

function toDto(row: ExcelImportRow): ExcelImportDto {
  return {
    id: row.id,
    importedAt: row.importedAt.toISOString(),
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    rowsProcessed: row.rowsProcessed,
    success: row.success,
    error: row.error ?? null,
    userId: row.userId,
    userEmail: row.userEmail,
    userName: row.userName,
  };
}

export async function recordExcelImport(entry: NewExcelImport): Promise<ExcelImportDto | null> {
  if (!isDatabaseConfigured()) {
    console.warn("[excelImports] DATABASE_URL not set — skipping import audit row");
    return null;
  }
  await ensureExcelImportsTable();
  const db = getDb();
  const [row] = await db
    .insert(excelImports)
    .values({
      id: randomUUID(),
      fileName: entry.fileName,
      sizeBytes: entry.sizeBytes,
      rowsProcessed: entry.rowsProcessed,
      success: entry.success,
      error: entry.error ?? null,
      userId: entry.userId,
      userEmail: entry.userEmail,
      userName: entry.userName,
    })
    .returning();
  return row ? toDto(row) : null;
}

export async function listExcelImports(options: { limit?: number } = {}): Promise<ExcelImportDto[]> {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not set — import history requires Postgres");
  }
  await ensureExcelImportsTable();
  const db = getDb();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const rows = await db.select().from(excelImports).orderBy(desc(excelImports.importedAt)).limit(limit);
  return rows.map(toDto);
}
