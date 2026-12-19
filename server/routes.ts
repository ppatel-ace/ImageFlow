import type { Express } from "express";
import { createServer, type Server } from "http";
import multer from "multer";
import { checkForNewExcelFile, isExcelSyncAvailable } from "./excelSync";
import { isExcelSftpIntegrationEnabled } from "./sftpImport";
import { isSharePointIntegrationEnabled, uploadFileToSharePoint } from "./sharepoint";
import { IntegrationDisabledError, integrationDisabledPayload } from "./integrations";
import { SchemaValidationError } from "./schemaBootstrap";
import {
  getAllWorkOrders,
  loadExcelFromBuffer,
  reloadExcelData,
  getCurrentFileName,
} from "./excelParser";
import { isImageflowAdminUser, requireAceSsoApp, type AceAuthRequest } from "./aceSso";
import { isDatabaseConfigured } from "./db";
import { listExcelImports, recordExcelImport } from "./excelImports";
import { listUploadHistory, recordUploadHistory } from "./uploadHistory";
import {
  getUploadJobStatuses,
  getUploadStats,
  retryUploadJob,
  stageUploadJob,
} from "./uploadJobs";
import { getUploadWorkerStatus, kickUploadWorker, runCheckinSweep } from "./uploadWorker";
import {
  MigrationConflictError,
  getMigrationOverview,
  listMigrationItems,
  pauseRun,
  retryFailed,
  startOrResume,
  startScan,
} from "./driveMigration";
import { getDriveReaderStatus, isGoogleDriveIntegrationEnabled, parseDriveFolderId } from "./googleDriveReader";
import { deleteManualPart, listPartOptions, recordManualPartSafely } from "./partOverrides";
import {
  CustomWorkOrderError,
  NO_CUSTOMER_FOLDER,
  createCustomWorkOrder,
  deleteCustomWorkOrder,
  findCustomWorkOrder,
  listCustomWorkOrders,
} from "./customWorkOrders";

const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_STATUS_IDS = 100;

const CLIENT_EVENTS = new Set(["storage_problem", "blob_unreadable", "send_error", "camera_reload"]);
const CLIENT_EVENT_MAX_BYTES = 4096;
const CLIENT_EVENT_WINDOW_MS = 10 * 60 * 1000;
const CLIENT_EVENT_LIMIT = 30;
const clientEventCounts = new Map<string, { count: number; windowStart: number }>();

function allowClientEvent(userId: string): boolean {
  const now = Date.now();
  const entry = clientEventCounts.get(userId);
  if (!entry || now - entry.windowStart > CLIENT_EVENT_WINDOW_MS) {
    if (clientEventCounts.size > 5000) clientEventCounts.clear();
    clientEventCounts.set(userId, { count: 1, windowStart: now });
    return true;
  }
  entry.count += 1;
  return entry.count <= CLIENT_EVENT_LIMIT;
}

function userIdOf(req: AceAuthRequest): string | null {
  const user = req.aceSsoUser;
  return user?.id || user?.sub || null;
}

/** Upload stats admins: SSO group containing "admin" or email in IMAGEFLOW_ADMIN_EMAILS. */
function isImageflowAdmin(req: AceAuthRequest): boolean {
  return isImageflowAdminUser(req.aceSsoUser);
}

function parseClientInfo(req: AceAuthRequest): Record<string, unknown> | null {
  const info: Record<string, unknown> = {};
  const device = req.get("x-imageflow-device");
  if (device) info.device = device.slice(0, 40);
  const raw = req.get("x-imageflow-client-ms");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "number" && Number.isFinite(v)) info[k] = Math.round(v);
        }
      }
    } catch {
      /* ignore malformed telemetry */
    }
  }
  return Object.keys(info).length ? info : null;
}

function markRequestStart(req: any, _res: any, next: any) {
  req.imageflowStartedAt = Date.now();
  next();
}

async function handleStageJob(req: AceAuthRequest & { imageflowStartedAt?: number }, res: any) {
  if (!isDatabaseConfigured()) {
    return res.status(503).json({
      error: "Staging queue unavailable",
      message: "DATABASE_URL is not configured; use the direct upload route.",
      fallback: "sync",
    });
  }
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }
  const kind = checkUploadFile(req.file);
  if (!kind.ok) return res.status(kind.status).json({ error: kind.error, message: kind.message });

  const { jobId, dept, workOrderNumber, imageName, rev } = req.body;
  if (!jobId || !JOB_ID_RE.test(String(jobId))) {
    return res.status(400).json({ error: "Missing or invalid jobId" });
  }
  const resolved = await resolveUploadMeta(req.body);
  if (!resolved.ok) return res.status(400).json({ error: resolved.error });
  const { customerName, partNumber } = resolved;

  const userId = userIdOf(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });
  const user = req.aceSsoUser!;

  const fileName = `${String(imageName)}.${kind.extension}`;

  try {
    const staged = await stageUploadJob({
      id: String(jobId).toLowerCase(),
      bytes: req.file.buffer,
      contentType: req.file.mimetype,
      fileName,
      dept: String(dept),
      customerName,
      workOrderNumber: String(workOrderNumber),
      partNumber,
      rev: String(rev ?? ""),
      userId,
      userEmail: user.email || "unknown",
      userName: user.name || user.email || "Unknown User",
      clientInfo: parseClientInfo(req),
      receivedMs: Date.now() - (req.imageflowStartedAt ?? Date.now()),
    });
    if (staged.ownerId !== userId) {
      return res.status(409).json({ error: "Job id already used" });
    }
    if (staged.created) {
      await recordManualPartSafely({
        workOrderNumber: String(workOrderNumber),
        partNumber,
        rev: String(rev ?? ""),
        customerName: customerName === NO_CUSTOMER_FOLDER ? "" : customerName,
        userId,
        userEmail: user.email || "",
        userName: user.name || user.email || "Unknown User",
      });
      console.log(
        `[upload] staged ${JSON.stringify({ id: staged.row.id, bytes: req.file.size, receivedMs: Date.now() - (req.imageflowStartedAt ?? Date.now()) })}`,
      );
      kickUploadWorker();
      res.locals.auditRecord = { type: "upload", id: staged.row.id, label: fileName };
    } else {
      (req as AceAuthRequest & { imageflowAuditSkip?: boolean }).imageflowAuditSkip = true;
    }
    res.status(202).json(staged.row);
  } catch (error: any) {
    console.error("[upload] stage failed:", error);
    res.status(500).json({ error: "Could not stage upload", message: error?.message || String(error) });
  }
}

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const VIDEO_TYPE_RE = /^video\/(mp4|webm|quicktime)\b/i;
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v"]);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_BYTES },
});
const requireImageflow = requireAceSsoApp("imageflow");

// Work-order workbooks are parsed in memory and never written to disk.
const MAX_EXCEL_BYTES = 50 * 1024 * 1024;
const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_EXCEL_BYTES },
});

function acceptExcelFile(req: AceAuthRequest, res: any, next: any) {
  excelUpload.single("excelFile")(req, res, (err: any) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "File too large",
        message: "Excel files must be 50 MB or smaller.",
      });
    }
    if (err) return next(err);
    next();
  });
}

async function handleExcelImport(req: AceAuthRequest, res: any) {
  const user = req.aceSsoUser!;
  const fileName = String(req.file?.originalname || "").slice(0, 300);
  const record = (outcome: { success: boolean; rowsProcessed: number; error?: string }) =>
    recordExcelImport({
      fileName: fileName || "unknown",
      sizeBytes: req.file?.size ?? 0,
      rowsProcessed: outcome.rowsProcessed,
      success: outcome.success,
      error: outcome.error ?? null,
      userId: userIdOf(req) || "unknown",
      userEmail: user.email || "unknown",
      userName: user.name || user.email || "Unknown User",
    }).catch((err: any) => {
      console.warn("[excel-import] audit row failed:", err?.message || err);
    });

  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded", message: "Choose the Open Orders .xlsx file." });
  }
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  if (ext !== "xlsx") {
    await record({ success: false, rowsProcessed: 0, error: `Rejected file type .${ext || "unknown"}` });
    return res.status(400).json({ error: "Wrong file type", message: "Upload the Sage Open Orders .xlsx file." });
  }

  const result = await loadExcelFromBuffer(req.file.buffer, fileName);
  if (!result.success) {
    await record({ success: false, rowsProcessed: 0, error: result.error });
    return res.status(422).json({ error: "Import failed", message: result.error });
  }

  await record({ success: true, rowsProcessed: result.rowsProcessed ?? 0 });
  res.locals.auditRecord = { type: "excel_import", label: fileName };
  res.json({
    success: true,
    message: "Work-order data updated from uploaded file",
    fileName: result.fileName,
    rowsProcessed: result.rowsProcessed,
    source: "manual upload",
  });
}

function acceptImageFile(req: AceAuthRequest, res: any, next: any) {
  upload.single("imageFile")(req, res, (err: any) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "File too large",
        message: "Videos must be 100 MB or smaller (about 2 minutes).",
      });
    }
    if (err) return next(err);
    next();
  });
}

type UploadKind =
  | { ok: true; extension: string }
  | { ok: false; status: number; error: string; message: string };

/** Photos (any image type, 25 MB) or videos (mp4 / webm / mov, 100 MB). */
function checkUploadFile(file: Express.Multer.File): UploadKind {
  const mime = file.mimetype || "";
  const ext = (file.originalname.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (VIDEO_TYPE_RE.test(mime)) {
    const fallback = /webm/i.test(mime) ? "webm" : /quicktime/i.test(mime) ? "mov" : "mp4";
    return { ok: true, extension: VIDEO_EXTENSIONS.has(ext) ? ext : fallback };
  }
  if (/^image\//i.test(mime)) {
    if (file.size > MAX_IMAGE_BYTES) {
      return { ok: false, status: 413, error: "File too large", message: "Image must be 25 MB or smaller." };
    }
    return { ok: true, extension: ext || "jpg" };
  }
  return {
    ok: false,
    status: 400,
    error: "Only photos and videos (mp4, webm, mov) can be uploaded",
    message: "Only photos and videos (mp4, webm, mov) can be uploaded",
  };
}

type ResolvedMeta =
  | { ok: true; customerName: string; partNumber: string }
  | { ok: false; error: string };

/** Customer and part are required, except on custom work orders (blank customer → "No Customer"). */
async function resolveUploadMeta(body: Record<string, unknown>): Promise<ResolvedMeta> {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const customerName = str(body.customerName);
  const partNumber = str(body.partNumber);
  const workOrderNumber = str(body.workOrderNumber);
  if (!str(body.dept) || !workOrderNumber || !str(body.imageName)) {
    return { ok: false, error: "Missing required fields" };
  }
  if (customerName && partNumber) return { ok: true, customerName, partNumber };
  let custom = null;
  try {
    custom = await findCustomWorkOrder(workOrderNumber);
  } catch (err) {
    console.warn("[custom-wo] lookup failed:", (err as Error).message);
  }
  if (!custom) {
    return { ok: false, error: "Customer and Part # are required (only custom work orders can leave them blank)" };
  }
  return { ok: true, customerName: customerName || NO_CUSTOMER_FOLDER, partNumber };
}

function customWorkOrderError(res: any, error: any) {
  if (error instanceof CustomWorkOrderError) return res.status(error.status).json({ error: error.message });
  if (error instanceof SchemaValidationError) {
    return res.status(503).json({ error: error.message, missing: error.missing });
  }
  console.error("[custom-wo] request failed:", error);
  res.status(500).json({ error: error?.message || String(error) });
}

function sendIntegrationDisabled(res: any, integration: string, message: string) {
  return res.status(503).json(integrationDisabledPayload(integration, message));
}

/** If WO cache is empty but SFTP is configured, pull Excel once before answering. */
async function ensureWorkOrderDataLoaded(): Promise<void> {
  if (getAllWorkOrders().length > 0 || !isExcelSyncAvailable()) return;
  const syncResult = await checkForNewExcelFile();
  if (syncResult.success) {
    await reloadExcelData();
  }
}

function folderOnlyPath(fullPath: string): string {
  const parts = fullPath.split("/").filter(Boolean);
  if (parts.length <= 1) return fullPath;
  return parts.slice(0, -1).join("/");
}

async function handleImageUpload(req: AceAuthRequest, res: any) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const kind = checkUploadFile(req.file);
    if (!kind.ok) return res.status(kind.status).json({ error: kind.error, message: kind.message });

    const { dept, workOrderNumber, imageName, rev } = req.body;
    const resolved = await resolveUploadMeta(req.body);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });
    const { customerName, partNumber } = resolved;

    const fileName = `${imageName}.${kind.extension}`;

    const result = await uploadFileToSharePoint(
      customerName,
      dept,
      workOrderNumber,
      fileName,
      req.file.buffer,
    );

    const user = req.aceSsoUser;
    await recordManualPartSafely({
      workOrderNumber: String(workOrderNumber),
      partNumber: String(partNumber ?? ""),
      rev: String(rev ?? ""),
      customerName: String(customerName),
      userId: user?.id || user?.sub || "unknown",
      userEmail: user?.email || "",
      userName: user?.name || user?.email || "Unknown User",
    });
    try {
      await recordUploadHistory({
        workOrderNumber: String(workOrderNumber),
        partNumber: String(partNumber ?? ""),
        rev: String(rev ?? ""),
        customerName: String(customerName),
        folderPath: folderOnlyPath(result.path),
        fileName,
        webUrl: result.webUrl ?? null,
        dept: String(dept),
        userId: user?.id || user?.sub || "unknown",
        userEmail: user?.email || "unknown",
        userName: user?.name || user?.email || "Unknown User",
      });
    } catch (histErr: any) {
      console.warn("[uploadHistory] failed to record:", histErr?.message || histErr);
    }

    res.locals.auditRecord = { type: "upload", label: fileName };
    res.json(result);
  } catch (error: any) {
    if (error instanceof IntegrationDisabledError) {
      return sendIntegrationDisabled(res, error.integration, error.message);
    }
    console.error("SharePoint upload error:", error);

    const msg: string = error.message || "";
    const isAuthFailure =
      msg.includes("Missing required env var") ||
      msg.includes("Azure token") ||
      msg.includes("UNAUTHORIZED") ||
      msg.includes("401") ||
      msg.includes("403");

    if (isAuthFailure) {
      return res.status(401).json({
        error: "SharePoint not configured",
        message:
          msg ||
          "SharePoint / Azure Graph credentials are missing or invalid. Check AZURE_* and SHAREPOINT_* env vars.",
        requiresAuth: true,
      });
    }

    res.status(500).json({
      error: "Upload failed",
      message: msg || "Unknown upload error",
    });
  }
}

export async function registerRoutes(app: Express): Promise<Server> {
  app.post(
    "/api/upload/sharepoint",
    requireImageflow,
    acceptImageFile,
    handleImageUpload,
  );
  // Alias — legacy client path kept for compatibility
  app.post(
    "/api/upload/gdrive",
    requireImageflow,
    acceptImageFile,
    handleImageUpload,
  );

  app.post(
    "/api/upload/jobs",
    markRequestStart,
    requireImageflow,
    acceptImageFile,
    handleStageJob,
  );

  app.get("/api/upload/jobs", requireImageflow, async (req: AceAuthRequest, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    if (!isDatabaseConfigured()) return res.json({ items: [], databaseConfigured: false });
    const ids = String(req.query.ids || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => JOB_ID_RE.test(s))
      .slice(0, MAX_STATUS_IDS);
    try {
      const items = await getUploadJobStatuses(userId, ids);
      res.json({ items, databaseConfigured: true });
    } catch (error: any) {
      console.error("[upload] status lookup failed:", error);
      res.status(500).json({ error: "Status lookup failed", message: error?.message || String(error) });
    }
  });

  app.post("/api/upload/jobs/:id/retry", requireImageflow, async (req: AceAuthRequest, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    const id = String(req.params.id || "").toLowerCase();
    if (!JOB_ID_RE.test(id)) return res.status(400).json({ error: "Invalid job id" });
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Staging queue unavailable" });
    try {
      const row = await retryUploadJob(userId, id);
      if (!row) return res.status(404).json({ error: "Job not found or not retryable" });
      kickUploadWorker();
      res.json(row);
    } catch (error: any) {
      console.error("[upload] retry failed:", error);
      res.status(500).json({ error: "Retry failed", message: error?.message || String(error) });
    }
  });

  // Device-side failures (storage aborts, unreadable photos, send errors, tab reloads)
  // never reach the queue; log them so they show up in the container log. No storage.
  app.post("/api/upload/client-events", requireImageflow, (req: AceAuthRequest, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    if (JSON.stringify(req.body ?? {}).length > CLIENT_EVENT_MAX_BYTES) {
      return res.status(413).json({ error: "Event too large" });
    }
    if (!allowClientEvent(userId)) return res.status(429).json({ error: "Too many events" });
    const clean = (v: unknown, max: number) =>
      typeof v === "string" ? v.replace(/[\r\n\t]+/g, " ").slice(0, max) : "";
    const event = clean(req.body?.event, 40);
    if (!CLIENT_EVENTS.has(event)) return res.status(400).json({ error: "Unknown event" });
    console.warn(
      `[upload-client] user=${clean(req.aceSsoUser?.email || userId, 120)} device=${clean(req.body?.device, 40)} ` +
        `online=${req.body?.online === false ? "no" : "yes"} event=${event} detail="${clean(req.body?.detail, 500)}" ` +
        `ua="${clean(req.body?.userAgent, 200)}"`,
    );
    res.status(204).end();
  });

  app.get("/api/upload/stats", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
    try {
      const stats = await getUploadStats(days);
      res.json({ ...stats, worker: getUploadWorkerStatus() });
    } catch (error: any) {
      console.error("[upload] stats failed:", error);
      res.status(500).json({ error: "Stats failed", message: error?.message || String(error) });
    }
  });

  // Admin: check in files the app left checked out. Runs in the background; poll /api/upload/stats → worker.lastSweep.
  app.post("/api/upload/checkin-sweep", requireImageflow, (req: AceAuthRequest, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    if (!isSharePointIntegrationEnabled()) {
      return sendIntegrationDisabled(res, "sharepoint", "SharePoint is disabled");
    }
    const mode = String(req.query.mode || req.body?.mode || "recent") === "full" ? "full" : "recent";
    void runCheckinSweep(mode);
    res.status(202).json({ started: true, mode, lastSweep: getUploadWorkerStatus().lastSweep });
  });

  // Admin: one-time Google Drive → SharePoint photo migration.
  const requireMigrationAdmin = (req: AceAuthRequest, res: any): boolean => {
    if (!isImageflowAdmin(req)) {
      res.status(403).json({ error: "Admin only" });
      return false;
    }
    if (!isDatabaseConfigured()) {
      res.status(503).json({ error: "DATABASE_URL not set" });
      return false;
    }
    return true;
  };
  const migrationIntegrationsReady = (res: any): boolean => {
    if (!isGoogleDriveIntegrationEnabled()) {
      sendIntegrationDisabled(
        res,
        "google-drive",
        "Google Drive is disabled. The Replit connector does not run in Azure. Set GOOGLE_SERVICE_ACCOUNT_JSON for the migration.",
      );
      return false;
    }
    if (!isSharePointIntegrationEnabled()) {
      sendIntegrationDisabled(res, "sharepoint", "SharePoint is disabled");
      return false;
    }
    return true;
  };
  const migrationError = (res: any, error: any) => {
    if (error instanceof IntegrationDisabledError) {
      return sendIntegrationDisabled(res, error.integration, error.message);
    }
    if (error instanceof SchemaValidationError) {
      return res.status(503).json({ error: error.message, missing: error.missing });
    }
    if (error instanceof MigrationConflictError) return res.status(409).json({ error: error.message });
    console.error("[migration] request failed:", error);
    res.status(500).json({ error: error?.message || String(error) });
  };

  app.get("/api/admin/drive-migration", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json(await getMigrationOverview());
    } catch (error) {
      migrationError(res, error);
    }
  });

  app.post("/api/admin/drive-migration/scan", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    if (!getDriveReaderStatus().configured) {
      return res.status(400).json({ error: "GOOGLE_SERVICE_ACCOUNT_JSON is not configured on the server." });
    }
    const folderId = parseDriveFolderId(String(req.body?.rootFolder ?? process.env.GDRIVE_MIGRATION_ROOT_ID ?? ""));
    if (!folderId) return res.status(400).json({ error: "Enter the Google Drive folder link or ID of the ACE folder." });
    const skip = Array.isArray(req.body?.skipFolders)
      ? req.body.skipFolders.map((s: unknown) => String(s).trim().slice(0, 200)).filter(Boolean).slice(0, 200)
      : [];
    try {
      const runId = await startScan(folderId, skip, req.aceSsoUser?.email || userIdOf(req) || "unknown");
      res.status(202).json({ runId });
    } catch (error) {
      migrationError(res, error);
    }
  });

  app.post("/api/admin/drive-migration/start", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json(await startOrResume());
    } catch (error) {
      migrationError(res, error);
    }
  });

  app.post("/api/admin/drive-migration/pause", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      await pauseRun();
      res.json({ paused: true });
    } catch (error) {
      migrationError(res, error);
    }
  });

  app.post("/api/admin/drive-migration/retry-failed", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json({ retried: await retryFailed() });
    } catch (error) {
      migrationError(res, error);
    }
  });

  app.get("/api/admin/drive-migration/items", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json(
        await listMigrationItems({
          status: req.query.status ? String(req.query.status) : undefined,
          kind: req.query.kind ? String(req.query.kind) : undefined,
          q: req.query.q ? String(req.query.q).slice(0, 200) : undefined,
          sort: req.query.sort ? String(req.query.sort) : undefined,
          dir: req.query.dir ? String(req.query.dir) : undefined,
          page: Number(req.query.page) || 1,
          pageSize: Number(req.query.pageSize) || 50,
        }),
      );
    } catch (error) {
      migrationError(res, error);
    }
  });

  app.get("/api/upload-history", requireImageflow, async (req: AceAuthRequest, res) => {
    try {
      const scope = String(req.query.scope || "mine").toLowerCase();
      const user = req.aceSsoUser;
      const userId = user?.id || user?.sub;

      if (scope === "all") {
        const rows = await listUploadHistory({});
        return res.json({
          scope: "all",
          databaseConfigured: isDatabaseConfigured(),
          items: rows,
        });
      }

      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }

      const rows = await listUploadHistory({ userId });
      res.json({
        scope: "mine",
        databaseConfigured: isDatabaseConfigured(),
        items: rows,
      });
    } catch (error: any) {
      console.error("Error fetching upload history:", error);
      res.status(500).json({
        error: "Failed to fetch upload history",
        message: error.message || String(error),
        databaseConfigured: isDatabaseConfigured(),
      });
    }
  });

  app.get("/api/work-orders", requireImageflow, async (_req, res) => {
    try {
      await ensureWorkOrderDataLoaded();
      res.json(getAllWorkOrders());
    } catch (error: any) {
      console.error("Error fetching work orders:", error);
      res.status(500).json({ error: "Failed to fetch work orders" });
    }
  });

  app.get("/api/custom-work-orders", requireImageflow, async (req: AceAuthRequest, res) => {
    try {
      res.json({
        databaseConfigured: isDatabaseConfigured(),
        items: await listCustomWorkOrders({ userId: userIdOf(req), isAdmin: isImageflowAdmin(req) }),
      });
    } catch (error) {
      customWorkOrderError(res, error);
    }
  });

  app.post("/api/custom-work-orders", requireImageflow, async (req: AceAuthRequest, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    const user = req.aceSsoUser!;
    const body = req.body ?? {};
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    try {
      await ensureWorkOrderDataLoaded();
      const created = await createCustomWorkOrder(
        {
          workOrderNumber: str(body.workOrderNumber),
          customerName: str(body.customerName),
          partNumber: str(body.partNumber),
          rev: str(body.rev),
          note: str(body.note),
          userId,
          userEmail: user.email || "",
          userName: user.name || user.email || "Unknown User",
        },
        { userId, isAdmin: isImageflowAdmin(req) },
      );
      res.locals.auditRecord = { type: "custom_work_order", id: created.id, label: created.workOrderNumber };
      res.status(201).json(created);
    } catch (error) {
      customWorkOrderError(res, error);
    }
  });

  app.delete("/api/custom-work-orders/:id", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    const id = String(req.params.id || "");
    if (!/^\d{1,18}$/.test(id)) return res.status(400).json({ error: "Invalid id" });
    try {
      const result = await deleteCustomWorkOrder(id, { userId: userIdOf(req), isAdmin: isImageflowAdmin(req) });
      if (result === "not_found") return res.status(404).json({ error: "Not found" });
      if (result === "forbidden") {
        return res.status(403).json({ error: "Only the person who created this work order or an admin can remove it" });
      }
      res.json({ deleted: true });
    } catch (error) {
      customWorkOrderError(res, error);
    }
  });

  app.get("/api/part-numbers/:workOrder", requireImageflow, async (req: AceAuthRequest, res) => {
    try {
      await ensureWorkOrderDataLoaded();
      const { workOrder } = req.params;
      res.json(await listPartOptions(workOrder, { userId: userIdOf(req), isAdmin: isImageflowAdmin(req) }));
    } catch (error: any) {
      console.error("Error fetching part numbers:", error);
      res.status(500).json({ error: "Failed to fetch part numbers" });
    }
  });

  app.delete("/api/part-numbers/:workOrder/manual/:id", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    const id = String(req.params.id || "");
    if (!/^\d{1,18}$/.test(id)) return res.status(400).json({ error: "Invalid id" });
    try {
      const result = await deleteManualPart(req.params.workOrder, id, {
        userId: userIdOf(req),
        isAdmin: isImageflowAdmin(req),
      });
      if (result === "not_found") return res.status(404).json({ error: "Not found" });
      if (result === "forbidden") {
        return res.status(403).json({ error: "Only the person who added this part number or an admin can remove it" });
      }
      res.json({ deleted: true });
    } catch (error: any) {
      console.error("[parts] delete failed:", error);
      res.status(500).json({ error: error?.message || "Delete failed" });
    }
  });

  app.get("/api/excel-info", requireImageflow, (req, res) => {
    try {
      const fileName = getCurrentFileName();
      res.json({ fileName });
    } catch (error: any) {
      console.error("Error getting Excel info:", error);
      res.status(500).json({ error: "Failed to get Excel info" });
    }
  });

  // Excel / work-order sync via SFTP (Sage Open Orders dump)
  app.post("/api/check-excel-updates", requireImageflow, async (req, res) => {
    if (!isExcelSftpIntegrationEnabled()) {
      return sendIntegrationDisabled(res, "excel-sftp", "Excel SFTP sync is disabled");
    }
    try {
      const syncResult = await checkForNewExcelFile();

      if (!syncResult.success) {
        return res.json(syncResult);
      }

      const reloadResult = await reloadExcelData();

      if (!reloadResult.success) {
        return res.status(500).json({
          success: false,
          message: "Excel file downloaded but failed to load",
          error: reloadResult.error,
        });
      }

      res.json({
        success: true,
        message: "Excel data updated successfully from SFTP",
        fileName: syncResult.fileName,
        fileDate: syncResult.fileDate,
        originalFileName: syncResult.originalFileName,
        currentFile: reloadResult.fileName,
        source: "SFTP",
      });
    } catch (error: any) {
      console.error("Error checking for Excel updates:", error);
      res.status(500).json({
        success: false,
        error: "Failed to check for Excel updates",
        message: error.message || String(error),
      });
    }
  });

  // Admin: manual upload of the Sage Open Orders workbook. Same parse/cache path
  // as "Check for Updates"; independent of the SFTP / SharePoint / Drive flags.
  app.post(
    "/api/admin/excel-import",
    requireImageflow,
    acceptExcelFile,
    async (req: AceAuthRequest, res) => {
      if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
      try {
        await handleExcelImport(req, res);
      } catch (error: any) {
        console.error("[excel-import] request failed:", error);
        res.status(500).json({ error: "Import failed", message: error?.message || String(error) });
      }
    },
  );

  app.get("/api/admin/excel-import/history", requireImageflow, async (req: AceAuthRequest, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!isDatabaseConfigured()) return res.json({ items: [], databaseConfigured: false });
    try {
      res.json({ items: await listExcelImports({ limit: 100 }), databaseConfigured: true });
    } catch (error: any) {
      console.error("[excel-import] history failed:", error);
      res.status(500).json({ error: "History lookup failed", message: error?.message || String(error) });
    }
  });

  const httpServer = createServer(app);

  return httpServer;
}
