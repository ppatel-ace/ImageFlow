/**
 * SharePoint uploads via Azure AD app client credentials (GCC High).
 * Token: login.microsoftonline.us → Graph: graph.microsoft.us
 * Auth: AZURE_CLIENT_SECRET, or certificate (PEM/key or Portainer base64 — preferred for Workload ID CA).
 * Prefer SHAREPOINT_SITE_ID when using Sites.Selected (hostname lookup often 403s).
 * Folder layout: {QC|Testing|Production}/{Customer}/{WorkOrder}/
 */

import { createHash, createSign, randomUUID, X509Certificate } from "crypto";
import { existsSync, readFileSync } from "fs";
import { IntegrationDisabledError, isIntegrationEnabled } from "./integrations";

interface TokenCache {
  accessToken: string;
  expiresAt: number;
}

const tokenCaches = new Map<string, TokenCache>();
const GRAPH_SCOPE = "https://graph.microsoft.us/.default";
let cachedSiteId: string | null = null;
let cachedDriveId: string | null = null;

const GRAPH_BASE = "https://graph.microsoft.us/v1.0";
const TOKEN_URL_BASE = "https://login.microsoftonline.us";
const CLIENT_ASSERTION_TYPE =
  "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

/**
 * SharePoint/OneDrive folder & file names cannot contain <>:"/\|?*
 * and must not start/end with a space or period (e.g. "CACI TECHNOLOGIES, INC.").
 */
export function sanitizePathSegment(value: string): string {
  let name = value
    .replace(/[<>:"/\\|?*#%\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  // Strip leading/trailing dots and spaces (SharePoint 400 if name ends with ".")
  name = name.replace(/^[.\s]+|[.\s]+$/g, "");
  // Avoid reserved device names / empty after sanitize
  if (!name) name = "_";
  return name;
}

function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

function base64Url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decodeBase64Env(name: string): Buffer {
  const raw = requireEnv(name);
  try {
    return Buffer.from(raw, "base64");
  } catch {
    throw new Error(`Invalid base64 in ${name}`);
  }
}

function hasCertificateConfigured(): boolean {
  return Boolean(
    process.env.AZURE_CLIENT_CERT_PEM_BASE64?.trim() ||
      process.env.AZURE_CLIENT_CERT_PATH?.trim(),
  );
}

function loadClientCertificate(): { privateKeyPem: string; x5tS256: string } {
  let certRaw: Buffer;
  let keyPem: string;

  const pemB64 = process.env.AZURE_CLIENT_CERT_PEM_BASE64?.trim();
  if (pemB64) {
    certRaw = decodeBase64Env("AZURE_CLIENT_CERT_PEM_BASE64");
    keyPem = decodeBase64Env("AZURE_CLIENT_CERT_KEY_BASE64").toString("utf8");
  } else {
    const certPath = requireEnv("AZURE_CLIENT_CERT_PATH");
    const keyPath =
      process.env.AZURE_CLIENT_CERT_KEY_PATH?.trim() ||
      certPath.replace(/\.(pem|cer|crt)$/i, ".key");

    if (!existsSync(certPath)) {
      throw new Error(`AZURE_CLIENT_CERT_PATH not found: ${certPath}`);
    }
    if (!existsSync(keyPath)) {
      throw new Error(`Private key not found: ${keyPath}`);
    }

    certRaw = readFileSync(certPath);
    keyPem = readFileSync(keyPath, "utf8");
  }

  // Accept PEM or DER (.cer)
  const x509 = new X509Certificate(certRaw);
  const x5tS256 = base64Url(createHash("sha256").update(x509.raw).digest());

  return { privateKeyPem: keyPem, x5tS256 };
}

function buildClientAssertion(tokenUrl: string, clientId: string): string {
  const { privateKeyPem, x5tS256 } = loadClientCertificate();
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(
    Buffer.from(
      JSON.stringify({
        alg: "RS256",
        typ: "JWT",
        "x5t#S256": x5tS256,
      }),
    ),
  );
  const payload = base64Url(
    Buffer.from(
      JSON.stringify({
        aud: tokenUrl,
        iss: clientId,
        sub: clientId,
        jti: randomUUID(),
        nbf: now - 60,
        exp: now + 600,
      }),
    ),
  );
  const data = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(data);
  signer.end();
  const signature = base64Url(signer.sign(privateKeyPem));
  return `${data}.${signature}`;
}

export function sharePointUsesManagedIdentity(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.SHAREPOINT_AUTH_MODE || "").trim().toLowerCase();
  return raw === "managed-identity" || raw === "managed_identity";
}

export function sharePointCredentialsPresent(): boolean {
  if (sharePointUsesManagedIdentity()) {
    // Opt-in only. An unset ENABLE_SHAREPOINT stays off in production.
    const flag = process.env.ENABLE_SHAREPOINT?.trim().toLowerCase();
    return flag === "1" || flag === "true" || flag === "on" || flag === "yes";
  }
  return Boolean(
    process.env.AZURE_TENANT_ID?.trim() &&
      process.env.AZURE_CLIENT_ID?.trim() &&
      getAzureCredentialMode() !== "none",
  );
}

/** Explicit false wins. Production leaves SharePoint on only when Graph credentials are set. */
export function isSharePointIntegrationEnabled(): boolean {
  const flag = process.env.ENABLE_SHAREPOINT?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return isIntegrationEnabled("ENABLE_SHAREPOINT", sharePointCredentialsPresent());
}

export function getAzureCredentialMode(): "secret" | "certificate" | "managed-identity" | "none" {
  if (sharePointUsesManagedIdentity()) return "managed-identity";
  const secret = process.env.AZURE_CLIENT_SECRET?.trim();
  const secretLooksLikeGuidOnly =
    !!secret &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(secret);

  if (secret && !secretLooksLikeGuidOnly) return "secret";
  if (hasCertificateConfigured()) return "certificate";
  return "none";
}

/** Prefer certificate for Workload ID; skip Secret-ID mistakes so cert can take over. */
function applyClientCredential(params: URLSearchParams, tokenUrl: string, clientId: string): void {
  const secret = process.env.AZURE_CLIENT_SECRET?.trim();
  const secretLooksLikeGuidOnly =
    !!secret &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(secret);

  if (secret && !secretLooksLikeGuidOnly) {
    params.set("client_secret", secret);
    return;
  }

  if (hasCertificateConfigured()) {
    params.set("client_assertion_type", CLIENT_ASSERTION_TYPE);
    params.set("client_assertion", buildClientAssertion(tokenUrl, clientId));
    return;
  }

  if (secretLooksLikeGuidOnly) {
    throw new Error(
      "AZURE_CLIENT_SECRET looks like a Secret ID (GUID), not the secret Value. " +
        "Delete AZURE_CLIENT_SECRET in Portainer and use certificate auth " +
        "(AZURE_CLIENT_CERT_PEM_BASE64 + AZURE_CLIENT_CERT_KEY_BASE64).",
    );
  }

  throw new Error(
    "Missing Azure credentials: set AZURE_CLIENT_CERT_PEM_BASE64 + AZURE_CLIENT_CERT_KEY_BASE64 (Portainer), " +
      "or AZURE_CLIENT_CERT_PATH (+ key), or AZURE_CLIENT_SECRET (secret Value, not Secret ID).",
  );
}

function sitesPermissionHint(status: number, body: string): string {
  if (status !== 403 && status !== 401) return "";
  return (
    ` Azure app lacks SharePoint access. Fix (GCC High admin): ` +
    `(1) App registration → API permissions → Microsoft Graph application ` +
    `Sites.Selected (or Sites.ReadWrite.All) + admin consent. ` +
    `(2) Grant that app Write on the site ` +
    `(Grant-PnPAzureADAppSitePermission / Graph site permissions). ` +
    `(3) Prefer setting SHAREPOINT_SITE_ID so the app skips site hostname lookup ` +
    `(Sites.Selected often returns 403 on /sites/{host}:{path}). ` +
    `Graph detail: ${body.slice(0, 180)}`
  );
}

async function getAccessToken(scope: string = GRAPH_SCOPE): Promise<string> {
  if (!isSharePointIntegrationEnabled()) {
    throw new IntegrationDisabledError("sharepoint", "SharePoint is disabled");
  }
  const cached = tokenCaches.get(scope);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.accessToken;
  }

  if (sharePointUsesManagedIdentity()) {
    const { DefaultAzureCredential } = await import("@azure/identity");
    const authorityHost = process.env.AZURE_AUTHORITY_HOST?.trim() || "https://login.microsoftonline.us";
    const credential = new DefaultAzureCredential({ authorityHost });
    const result = await credential.getToken(scope);
    if (!result?.token) {
      throw new Error("Managed identity did not return a Graph token");
    }
    tokenCaches.set(scope, {
      accessToken: result.token,
      expiresAt: result.expiresOnTimestamp,
    });
    return result.token;
  }

  const tenantId = requireEnv("AZURE_TENANT_ID");
  const clientId = requireEnv("AZURE_CLIENT_ID");
  const tokenUrl = `${TOKEN_URL_BASE}/${tenantId}/oauth2/v2.0/token`;

  const params = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    scope,
  });

  applyClientCredential(params, tokenUrl, clientId);

  const tokenController = new AbortController();
  const tokenTimer = setTimeout(() => tokenController.abort(), 30_000);
  let res: Response;
  try {
    res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      signal: tokenController.signal,
    });
  } catch (err) {
    const name = err && typeof err === "object" ? (err as { name?: string }).name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error("Azure token request timed out after 30000ms");
    }
    throw err;
  } finally {
    clearTimeout(tokenTimer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Azure token request failed (${res.status}): ${text.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) {
    throw new Error("Azure token response missing access_token");
  }

  tokenCaches.set(scope, {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  });
  return data.access_token;
}

type GraphRequestInit = RequestInit & { timeoutMs?: number };

const METADATA_TIMEOUT_MS = 30_000;
const CONTENT_TIMEOUT_MS = 120_000;
const SIMPLE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
/** Graph upload-session chunks must be multiples of 320 KiB (except the last). */
const UPLOAD_CHUNK_BYTES = 320 * 1024 * 16; // 5,242,880
const MAX_GRAPH_ATTEMPTS = 3;

const ensuredFolders = new Set<string>();

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBinaryBody(body: BodyInit | null | undefined): boolean {
  return (
    typeof Buffer !== "undefined" &&
    (body instanceof Buffer || body instanceof Uint8Array)
  );
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name;
  return name === "AbortError" || name === "TimeoutError";
}

function retryAfterMs(res: Response, attempt: number): number {
  const raw = res.headers.get("Retry-After");
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed >= 0) return Math.min(parsed * 1000, 15_000);
  return Math.min(1000 * 2 ** (attempt - 1), 8_000);
}

async function graphFetch(
  path: string,
  init: GraphRequestInit = {},
): Promise<Response> {
  const { timeoutMs = METADATA_TIMEOUT_MS, signal: userSignal, ...rest } = init;
  const token = await getAccessToken();
  const url = path.startsWith("http") ? path : `${GRAPH_BASE}${path}`;
  const headers = new Headers(rest.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (!headers.has("Content-Type") && rest.body && !isBinaryBody(rest.body)) {
    headers.set("Content-Type", "application/json");
  }
  const signal = userSignal ?? timeoutSignal(timeoutMs);
  return fetch(url, { ...rest, headers, signal });
}

async function graphFetchWithRetry(
  path: string,
  init: GraphRequestInit = {},
  maxAttempts = MAX_GRAPH_ATTEMPTS,
): Promise<Response> {
  let lastAbort: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await graphFetch(path, init);
      if (res.status === 429 || res.status === 503) {
        if (attempt === maxAttempts) return res;
        const waitMs = retryAfterMs(res, attempt);
        await res.text().catch(() => "");
        await sleep(waitMs);
        continue;
      }
      return res;
    } catch (err) {
      if (isAbortError(err) && attempt < maxAttempts) {
        lastAbort = err instanceof Error ? err : new Error(String(err));
        await sleep(1000 * attempt);
        continue;
      }
      if (isAbortError(err)) {
        throw new Error(
          `SharePoint request timed out after ${init.timeoutMs ?? METADATA_TIMEOUT_MS}ms`,
        );
      }
      throw err;
    }
  }
  throw lastAbort ?? new Error("SharePoint request failed");
}

async function resolveSiteId(): Promise<string> {
  if (cachedSiteId) return cachedSiteId;

  const configured = process.env.SHAREPOINT_SITE_ID?.trim();
  if (configured) {
    // Validate the app can actually read this site
    const res = await graphFetchWithRetry(`/sites/${configured}`);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `SHAREPOINT_SITE_ID is set but not accessible (${res.status}).` +
          sitesPermissionHint(res.status, text),
      );
    }
    cachedSiteId = configured;
    return cachedSiteId;
  }

  const hostname =
    process.env.SHAREPOINT_SITE_HOSTNAME?.trim() || "aceelectronics.sharepoint.us";
  const sitePath =
    process.env.SHAREPOINT_SITE_PATH?.trim() || "/sites/jobtravelerphotos";
  const normalizedPath = sitePath.startsWith("/") ? sitePath : `/${sitePath}`;

  // Graph: GET /sites/{hostname}:{server-relative-path}
  // Note: with Sites.Selected this call often 403s — set SHAREPOINT_SITE_ID instead.
  const res = await graphFetchWithRetry(
    `/sites/${encodeURIComponent(hostname)}:${normalizedPath}`,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Failed to resolve SharePoint site (${res.status}).` +
        sitesPermissionHint(res.status, text) +
        (statusIsAccessDenied(res.status)
          ? ` Set SHAREPOINT_SITE_ID to the full Graph site id for ${hostname}${normalizedPath}.`
          : ` Raw: ${text.slice(0, 200)}`),
    );
  }
  const site = (await res.json()) as { id?: string };
  if (!site.id) throw new Error("SharePoint site response missing id");
  cachedSiteId = site.id;
  return cachedSiteId;
}

function statusIsAccessDenied(status: number): boolean {
  return status === 401 || status === 403;
}

async function resolveDriveId(siteId: string): Promise<string> {
  if (cachedDriveId) return cachedDriveId;

  const configured = process.env.SHAREPOINT_DRIVE_ID?.trim();
  if (configured) {
    cachedDriveId = configured;
    return cachedDriveId;
  }

  const res = await graphFetchWithRetry(`/sites/${siteId}/drive`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Failed to resolve default drive (${res.status}).` +
        sitesPermissionHint(res.status, text),
    );
  }
  const drive = (await res.json()) as { id?: string };
  if (!drive.id) throw new Error("SharePoint drive response missing id");
  cachedDriveId = drive.id;
  return cachedDriveId;
}

function driveItemPath(segments: string[]): string {
  return segments.map(encodeURIComponent).join("/");
}

async function ensureFolderPath(driveId: string, folderPath: string): Promise<void> {
  const cacheKey = `${driveId}:${folderPath}`;
  if (ensuredFolders.has(cacheKey)) return;

  const parts = folderPath.split("/").filter(Boolean);

  const leafProbe = await graphFetchWithRetry(
    `/drives/${driveId}/root:/${driveItemPath(parts)}`,
  );
  if (leafProbe.ok) {
    await leafProbe.text().catch(() => "");
    ensuredFolders.add(cacheKey);
    return;
  }
  await leafProbe.text().catch(() => "");

  const built: string[] = [];

  for (const part of parts) {
    const parentSegments = [...built];
    built.push(part);

    const probe = await graphFetchWithRetry(
      `/drives/${driveId}/root:/${driveItemPath(built)}`,
    );
    if (probe.ok) continue;
    if (probe.status !== 404) {
      const text = await probe.text().catch(() => "");
      throw new Error(
        `Failed to check folder ${built.join("/")} (${probe.status}): ${text.slice(0, 200)}` +
          sitesPermissionHint(probe.status, text),
      );
    }

    const createUrl =
      parentSegments.length === 0
        ? `/drives/${driveId}/root/children`
        : `/drives/${driveId}/root:/${driveItemPath(parentSegments)}:/children`;

    const createRes = await graphFetchWithRetry(createUrl, {
      method: "POST",
      body: JSON.stringify({
        name: part,
        folder: {},
        "@microsoft.graph.conflictBehavior": "fail",
      }),
    });

    // 409 = already created concurrently — treat as success
    if (!createRes.ok && createRes.status !== 409) {
      const text = await createRes.text().catch(() => "");
      throw new Error(
        `Failed to create folder ${part} (${createRes.status}): ${text.slice(0, 200)}` +
          sitesPermissionHint(createRes.status, text),
      );
    }
  }

  ensuredFolders.add(cacheKey);
}

type DriveItemInfo = { id: string; webUrl?: string };

async function getDriveItemInfo(
  driveId: string,
  itemPath: string,
): Promise<DriveItemInfo | null> {
  const segments = itemPath.split("/").filter(Boolean);
  const res = await graphFetchWithRetry(
    `/drives/${driveId}/root:/${driveItemPath(segments)}`,
  );
  if (res.status === 404) {
    await res.text().catch(() => "");
    return null;
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Failed to look up SharePoint item ${itemPath} (${res.status}): ${text.slice(0, 200)}` +
        sitesPermissionHint(res.status, text),
    );
  }
  const data = (await res.json()) as { id?: string; webUrl?: string };
  if (!data.id) return null;
  return { id: data.id, webUrl: data.webUrl };
}

/** Upload landed in SharePoint but is still checked out (invisible to everyone but the app). */
export class SharePointCheckinError extends Error {
  constructor(
    message: string,
    readonly itemId: string,
    readonly path: string,
    readonly webUrl: string | undefined,
  ) {
    super(message);
    this.name = "SharePointCheckinError";
  }
}

type ItemPublication = {
  id: string;
  webUrl?: string;
  publication?: { level?: string };
  lastModifiedBy?: { application?: { id?: string }; user?: { id?: string } };
};

const PUBLICATION_SELECT = "$select=id,name,webUrl,publication,lastModifiedBy";

async function getItemPublication(driveId: string, itemId: string): Promise<ItemPublication> {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}?${PUBLICATION_SELECT}`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Failed to read SharePoint item ${itemId} (${res.status}): ${text.slice(0, 200)}` +
        sitesPermissionHint(res.status, text),
    );
  }
  return (await res.json()) as ItemPublication;
}

function isCheckedOut(item: ItemPublication): boolean {
  return item.publication?.level === "checkout";
}

/**
 * Check the item in, then confirm with Graph that it is no longer checked out.
 * The check-in response alone is not trusted: libraries with required columns reject
 * check-in with 400 while the file stays checked out to the app identity.
 */
async function checkInAndVerify(
  driveId: string,
  itemId: string,
  comment: string,
): Promise<{ webUrl?: string }> {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}/checkin`, {
    method: "POST",
    body: JSON.stringify({ comment, checkInAs: "published" }),
  });
  const checkinDetail = res.ok
    ? ""
    : `check-in returned ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
  if (res.ok) await res.text().catch(() => "");

  const item = await getItemPublication(driveId, itemId);
  if (!isCheckedOut(item)) return { webUrl: item.webUrl };

  throw new Error(
    `SharePoint file is still checked out after check-in` +
      (checkinDetail ? ` (${checkinDetail})` : "") +
      `. Check the library's required columns / check-in permissions.` +
      (res.status === 401 || res.status === 403 ? sitesPermissionHint(res.status, checkinDetail) : ""),
  );
}

async function releaseBeforeOverwrite(driveId: string, itemId: string, comment: string): Promise<void> {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}/checkin`, {
    method: "POST",
    body: JSON.stringify({ comment, checkInAs: "published" }),
  });
  await res.text().catch(() => "");
}

async function checkoutDriveItem(driveId: string, itemId: string): Promise<void> {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}/checkout`, {
    method: "POST",
  });
  if (res.ok) return;
  const text = await res.text().catch(() => "");
  if (
    res.status === 400 ||
    res.status === 409 ||
    /already checked out|checked.?out/i.test(text)
  ) {
    return;
  }
  throw new Error(
    `SharePoint check-out failed (${res.status}): ${text.slice(0, 200)}` +
      sitesPermissionHint(res.status, text),
  );
}

async function prepareExistingItemForOverwrite(
  driveId: string,
  folderPath: string,
  fileName: string,
): Promise<string | null> {
  const existing = await getDriveItemInfo(driveId, `${folderPath}/${fileName}`);
  if (!existing?.id) return null;
  await releaseBeforeOverwrite(
    driveId,
    existing.id,
    `ImageFlow release before overwrite: ${fileName}`,
  );
  await checkoutDriveItem(driveId, existing.id);
  return existing.id;
}

function lockedByOtherMessage(fileName: string, folderPath: string, detail: string): Error {
  return new Error(
    `SharePoint file "${folderPath}/${fileName}" is checked out by another user. ` +
      `Open the file in SharePoint, Check In (or Discard Check Out), then try Upload again. ` +
      `(${detail.slice(0, 200)})`,
  );
}

async function putSimpleContent(
  driveId: string,
  folderPath: string,
  fileName: string,
  fileBuffer: Buffer,
): Promise<DriveItemInfo> {
  const uploadPath = `/drives/${driveId}/root:/${driveItemPath([
    ...folderPath.split("/").filter(Boolean),
    fileName,
  ])}:/content`;

  const uploadRes = await graphFetchWithRetry(uploadPath, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: fileBuffer,
    timeoutMs: CONTENT_TIMEOUT_MS,
  });

  if (!uploadRes.ok) {
    const text = await uploadRes.text().catch(() => "");
    throw new Error(
      `SharePoint upload failed (${uploadRes.status}): ${text.slice(0, 300)}` +
        sitesPermissionHint(uploadRes.status, text),
    );
  }

  const uploaded = (await uploadRes.json().catch(() => ({}))) as {
    id?: string;
    webUrl?: string;
  };
  if (uploaded.id) return { id: uploaded.id, webUrl: uploaded.webUrl };
  const lookedUp = await getDriveItemInfo(driveId, `${folderPath}/${fileName}`);
  if (lookedUp?.id) return lookedUp;
  throw new Error(`SharePoint upload succeeded but returned no item id for ${fileName}`);
}

async function putSessionChunk(
  uploadUrl: string,
  chunk: Buffer,
  offset: number,
  total: number,
): Promise<Response> {
  const end = offset + chunk.length - 1;
  let lastAbort: Error | null = null;
  for (let attempt = 1; attempt <= MAX_GRAPH_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Length": String(chunk.length),
          "Content-Range": `bytes ${offset}-${end}/${total}`,
        },
        body: chunk,
        signal: timeoutSignal(CONTENT_TIMEOUT_MS),
      });
      if (res.status === 429 || res.status === 503) {
        if (attempt === MAX_GRAPH_ATTEMPTS) return res;
        const waitMs = retryAfterMs(res, attempt);
        await res.text().catch(() => "");
        await sleep(waitMs);
        continue;
      }
      return res;
    } catch (err) {
      if (isAbortError(err) && attempt < MAX_GRAPH_ATTEMPTS) {
        lastAbort = err instanceof Error ? err : new Error(String(err));
        await sleep(1000 * attempt);
        continue;
      }
      if (isAbortError(err)) {
        throw new Error(
          `SharePoint chunk upload timed out after ${CONTENT_TIMEOUT_MS}ms (bytes ${offset}-${end})`,
        );
      }
      throw err;
    }
  }
  throw lastAbort ?? new Error("SharePoint chunk upload failed");
}

async function putViaUploadSession(
  driveId: string,
  folderPath: string,
  fileName: string,
  fileBuffer: Buffer,
): Promise<DriveItemInfo> {
  const itemPath = driveItemPath([
    ...folderPath.split("/").filter(Boolean),
    fileName,
  ]);
  const sessionRes = await graphFetchWithRetry(
    `/drives/${driveId}/root:/${itemPath}:/createUploadSession`,
    {
      method: "POST",
      body: JSON.stringify({
        item: {
          "@microsoft.graph.conflictBehavior": "replace",
          name: fileName,
        },
      }),
    },
  );
  if (!sessionRes.ok) {
    const text = await sessionRes.text().catch(() => "");
    throw new Error(
      `SharePoint upload session failed (${sessionRes.status}): ${text.slice(0, 300)}` +
        sitesPermissionHint(sessionRes.status, text),
    );
  }
  const session = (await sessionRes.json()) as { uploadUrl?: string };
  if (!session.uploadUrl) {
    throw new Error("SharePoint upload session missing uploadUrl");
  }

  let offset = 0;
  let lastItem: DriveItemInfo | null = null;
  while (offset < fileBuffer.length) {
    const endExclusive = Math.min(offset + UPLOAD_CHUNK_BYTES, fileBuffer.length);
    const chunk = fileBuffer.subarray(offset, endExclusive);
    const chunkRes = await putSessionChunk(
      session.uploadUrl,
      chunk,
      offset,
      fileBuffer.length,
    );
    if (chunkRes.status === 200 || chunkRes.status === 201) {
      const uploaded = (await chunkRes.json().catch(() => ({}))) as {
        id?: string;
        webUrl?: string;
      };
      if (uploaded.id) lastItem = { id: uploaded.id, webUrl: uploaded.webUrl };
    } else if (chunkRes.status === 202) {
      await chunkRes.text().catch(() => "");
    } else {
      const text = await chunkRes.text().catch(() => "");
      throw new Error(
        `SharePoint chunk upload failed (${chunkRes.status}) at byte ${offset}: ${text.slice(0, 300)}` +
          sitesPermissionHint(chunkRes.status, text),
      );
    }
    offset = endExclusive;
  }

  if (lastItem?.id) return lastItem;
  const lookedUp = await getDriveItemInfo(driveId, `${folderPath}/${fileName}`);
  if (lookedUp?.id) return lookedUp;
  throw new Error(`SharePoint upload session finished but item ${fileName} was not found`);
}

async function putFileContent(
  driveId: string,
  folderPath: string,
  fileName: string,
  fileBuffer: Buffer,
): Promise<DriveItemInfo> {
  if (fileBuffer.length >= SIMPLE_UPLOAD_MAX_BYTES) {
    return putViaUploadSession(driveId, folderPath, fileName, fileBuffer);
  }
  try {
    return await putSimpleContent(driveId, folderPath, fileName, fileBuffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/413|too large|max.*size|Request Entity Too Large/i.test(msg)) {
      return putViaUploadSession(driveId, folderPath, fileName, fileBuffer);
    }
    throw err;
  }
}

export type SharePointUploadTimings = {
  tokenMs: number;
  siteMs: number;
  folderMs: number;
  putMs: number;
  checkinMs: number;
  totalMs: number;
  lockedRetry: boolean;
};

export async function uploadFileToSharePoint(
  customerName: string,
  dept: string,
  workOrderNumber: string,
  fileName: string,
  fileBuffer: Buffer,
): Promise<SharePointUploadResult> {
  const folderPath = [dept, customerName, workOrderNumber].map(sanitizePathSegment).join("/");
  return uploadFileToSharePointFolder(folderPath, sanitizePathSegment(fileName), fileBuffer);
}

export type SharePointUploadResult = {
  success: true;
  path: string;
  itemId: string;
  webUrl?: string;
  timings: SharePointUploadTimings;
};

/** Upload + strict check-in into an already-sanitized folder path ("A/B/C"). */
export async function uploadFileToSharePointFolder(
  folderPath: string,
  sanitizedFile: string,
  fileBuffer: Buffer,
): Promise<SharePointUploadResult> {
  const startedAt = Date.now();
  let mark = startedAt;
  const lap = () => {
    const now = Date.now();
    const ms = now - mark;
    mark = now;
    return ms;
  };

  await getAccessToken();
  const tokenMs = lap();
  const siteId = await resolveSiteId();
  const driveId = await resolveDriveId(siteId);
  const siteMs = lap();

  await ensureFolderPath(driveId, folderPath);
  const folderMs = lap();

  // Filenames are timestamped, so the item is usually new: upload first and only
  // run the check-in/check-out dance when Graph reports the existing item is locked.
  let lockedRetry = false;
  let uploaded: DriveItemInfo;
  try {
    uploaded = await putFileContent(driveId, folderPath, sanitizedFile, fileBuffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/423|resourceLocked|resourceCheckedOut|checked-out by another/i.test(msg)) {
      lockedRetry = true;
      console.warn(
        `[sharepoint] PUT locked for "${sanitizedFile}", retrying after check-in/check-out`,
      );
      await prepareExistingItemForOverwrite(driveId, folderPath, sanitizedFile);
      try {
        uploaded = await putFileContent(driveId, folderPath, sanitizedFile, fileBuffer);
      } catch (retryErr) {
        const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
        if (/423|resourceLocked|resourceCheckedOut|checked-out by another/i.test(retryMsg)) {
          throw lockedByOtherMessage(sanitizedFile, folderPath, retryMsg);
        }
        throw retryErr;
      }
    } else {
      throw err;
    }
  }

  if (!uploaded.id) {
    const lookedUp = await getDriveItemInfo(driveId, `${folderPath}/${sanitizedFile}`);
    if (!lookedUp?.id) {
      throw new Error(
        `SharePoint upload of ${sanitizedFile} did not return an item id; cannot check in`,
      );
    }
    uploaded = lookedUp;
  }
  const putMs = lap();

  // Require Check Out libraries leave Graph PUTs checked out to the app identity
  // until check-in — fail the upload if the file would stay invisible in Documents.
  const itemPath = `${folderPath}/${sanitizedFile}`;
  let checkedIn: { webUrl?: string };
  try {
    checkedIn = await checkInAndVerify(driveId, uploaded.id, `ImageFlow upload: ${sanitizedFile}`);
  } catch (err) {
    throw new SharePointCheckinError(
      err instanceof Error ? err.message : String(err),
      uploaded.id,
      itemPath,
      uploaded.webUrl,
    );
  }
  const checkinMs = lap();

  return {
    success: true,
    path: itemPath,
    itemId: uploaded.id,
    webUrl: checkedIn.webUrl ?? uploaded.webUrl,
    timings: {
      tokenMs,
      siteMs,
      folderMs,
      putMs,
      checkinMs,
      totalMs: Date.now() - startedAt,
      lockedRetry,
    },
  };
}

async function resolveDrive(): Promise<string> {
  await getAccessToken();
  const siteId = await resolveSiteId();
  return resolveDriveId(siteId);
}

/** Re-run check-in for an upload whose content already landed (repair sweeper). */
export async function retryCheckIn(
  itemId: string | null,
  itemPath: string,
): Promise<{ itemId: string; webUrl?: string }> {
  const driveId = await resolveDrive();
  let id = itemId;
  if (!id) {
    const found = await getDriveItemInfo(driveId, itemPath);
    if (!found?.id) throw new Error(`SharePoint item ${itemPath} not found for check-in`);
    id = found.id;
  }
  const fileName = itemPath.split("/").pop() || itemPath;
  const result = await checkInAndVerify(driveId, id, `ImageFlow upload: ${fileName}`);
  return { itemId: id, webUrl: result.webUrl };
}

export type SharePointFileState = { id: string; webUrl?: string; checkedOut: boolean };

/** Look up a file by path ("Dept/Customer/WO/name.jpg"); null when it does not exist. */
export async function lookupSharePointFile(itemPath: string): Promise<SharePointFileState | null> {
  const driveId = await resolveDrive();
  const segments = itemPath.split("/").filter(Boolean);
  const res = await graphFetchWithRetry(`/drives/${driveId}/root:/${driveItemPath(segments)}?${PUBLICATION_SELECT}`);
  if (res.status === 404) {
    await res.text().catch(() => "");
    return null;
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to look up SharePoint item ${itemPath} (${res.status}): ${text.slice(0, 200)}` + sitesPermissionHint(res.status, text));
  }
  const item = (await res.json()) as ItemPublication;
  return { id: item.id, webUrl: item.webUrl, checkedOut: isCheckedOut(item) };
}

/** Check in an item whoever holds the checkout (migration cleanup chosen by the operator). */
export async function checkInAnyCheckout(itemId: string, comment: string): Promise<{ webUrl?: string }> {
  const driveId = await resolveDrive();
  return checkInAndVerify(driveId, itemId, comment);
}

type FolderChild = ItemPublication & { name: string; folder?: unknown; file?: unknown };

/** Children of a folder path; [] when the folder does not exist. */
async function listChildrenByPath(folderPath: string): Promise<FolderChild[]> {
  const driveId = await resolveDrive();
  const segments = folderPath.split("/").filter(Boolean);
  const select = "$select=id,name,webUrl,folder,file,publication,lastModifiedBy&$top=200";
  let url: string | null =
    segments.length === 0
      ? `/drives/${driveId}/root/children?${select}`
      : `/drives/${driveId}/root:/${driveItemPath(segments)}:/children?${select}`;
  const out: FolderChild[] = [];
  while (url) {
    const res = await graphFetchWithRetry(url);
    if (res.status === 404) {
      await res.text().catch(() => "");
      return [];
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Failed to list SharePoint folder ${folderPath} (${res.status}): ${text.slice(0, 200)}` + sitesPermissionHint(res.status, text));
    }
    const page = (await res.json()) as { value?: FolderChild[]; "@odata.nextLink"?: string };
    out.push(...(page.value ?? []));
    url = page["@odata.nextLink"] ?? null;
  }
  return out;
}

export async function listSharePointSubfolders(folderPath: string): Promise<string[]> {
  return (await listChildrenByPath(folderPath)).filter((c) => c.folder).map((c) => c.name);
}

/** Check in every checked-out file directly inside a folder (any user's checkout). */
export async function checkInFolderCheckouts(folderPath: string): Promise<CheckinSweepResult> {
  const driveId = await resolveDrive();
  const result = emptySweep();
  for (const child of await listChildrenByPath(folderPath)) {
    if (!child.file) continue;
    result.scanned++;
    if (!isCheckedOut(child)) continue;
    result.checkedOutByApp++;
    try {
      await checkInAndVerify(driveId, child.id, "ImageFlow migration: check in leftover checkout");
      result.checkedIn++;
    } catch (err) {
      result.failed++;
      if (result.errors.length < 10) result.errors.push(`${child.name}: ${(err as Error).message.slice(0, 200)}`);
    }
  }
  return result;
}

/** Rename a folder in place; fails (409) if the new name already exists. */
export async function renameSharePointFolder(folderPath: string, newName: string): Promise<void> {
  const driveId = await resolveDrive();
  const segments = folderPath.split("/").filter(Boolean);
  const res = await graphFetchWithRetry(`/drives/${driveId}/root:/${driveItemPath(segments)}`, {
    method: "PATCH",
    body: JSON.stringify({ name: newName, "@microsoft.graph.conflictBehavior": "fail" }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to rename ${folderPath} → ${newName} (${res.status}): ${text.slice(0, 200)}`);
  }
  await res.text().catch(() => "");
  for (const key of Array.from(ensuredFolders)) {
    if (key.includes(`:${folderPath}`)) ensuredFolders.delete(key);
  }
}

/** Only touch files the app itself left checked out — never a person's checkout. */
function isCheckedOutByApp(item: ItemPublication): boolean {
  if (!isCheckedOut(item)) return false;
  const clientId = process.env.AZURE_CLIENT_ID?.trim().toLowerCase();
  const appId = item.lastModifiedBy?.application?.id?.toLowerCase();
  return Boolean(clientId && appId && appId === clientId);
}

export type CheckinSweepResult = {
  scanned: number;
  checkedOutByApp: number;
  checkedIn: number;
  failed: number;
  errors: string[];
};

function emptySweep(): CheckinSweepResult {
  return { scanned: 0, checkedOutByApp: 0, checkedIn: 0, failed: 0, errors: [] };
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const next = items[index++];
      await fn(next);
    }
  });
  await Promise.all(workers);
}

async function sweepItem(driveId: string, item: ItemPublication, result: CheckinSweepResult): Promise<void> {
  result.scanned++;
  if (!isCheckedOutByApp(item)) return;
  result.checkedOutByApp++;
  try {
    await checkInAndVerify(driveId, item.id, "ImageFlow check-in sweep");
    result.checkedIn++;
  } catch (err) {
    result.failed++;
    if (result.errors.length < 10) {
      result.errors.push(`${item.id}: ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}`);
    }
  }
}

/** Check in any of these recent upload paths that the app left checked out. */
export async function sweepPathsCheckedOutByApp(paths: string[]): Promise<CheckinSweepResult> {
  const driveId = await resolveDrive();
  const result = emptySweep();
  await mapLimit(Array.from(new Set(paths)), 4, async (itemPath) => {
    const segments = itemPath.split("/").filter(Boolean);
    const res = await graphFetchWithRetry(
      `/drives/${driveId}/root:/${driveItemPath(segments)}?${PUBLICATION_SELECT}`,
    );
    if (!res.ok) {
      await res.text().catch(() => "");
      return;
    }
    await sweepItem(driveId, (await res.json()) as ItemPublication, result);
  });
  return result;
}

/** Walk the whole library (one-time cleanup of files the old build left checked out). */
export async function sweepTreeCheckedOutByApp(): Promise<CheckinSweepResult> {
  const driveId = await resolveDrive();
  const result = emptySweep();
  const folders: string[] = [`/drives/${driveId}/root/children`];
  const select = "$select=id,name,webUrl,folder,file,publication,lastModifiedBy&$top=200";

  while (folders.length > 0) {
    const batch = folders.splice(0, 4);
    await Promise.all(
      batch.map(async (start) => {
        let url: string | null = start.includes("?") ? start : `${start}?${select}`;
        while (url) {
          const res = await graphFetchWithRetry(url);
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            if (result.errors.length < 10) result.errors.push(`list ${res.status}: ${text.slice(0, 160)}`);
            return;
          }
          const page = (await res.json()) as {
            value?: (ItemPublication & { folder?: unknown; file?: unknown })[];
            "@odata.nextLink"?: string;
          };
          for (const child of page.value ?? []) {
            if (child.folder) folders.push(`/drives/${driveId}/items/${child.id}/children`);
            else if (child.file) await sweepItem(driveId, child, result);
          }
          url = page["@odata.nextLink"] ?? null;
        }
      }),
    );
  }
  return result;
}

/** Delete one item by id (used to undo an upload SharePoint silently renamed). */
export async function deleteSharePointItem(itemId: string): Promise<void> {
  const driveId = await resolveDrive();
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to delete SharePoint item ${itemId} (${res.status}): ${text.slice(0, 200)}`);
  }
  await res.text().catch(() => "");
}

// ── SharePoint REST: files checked out with no checked-in version ────────────
// Graph cannot see these (only the person holding the checkout can), yet they still
// own the name: an upload of the same name gets 423 or is silently saved as "name (1)".

function sharePointHost(): string {
  return process.env.SHAREPOINT_SITE_HOSTNAME?.trim() || "aceelectronics.sharepoint.us";
}

/** `path` is relative to the site, e.g. "/_api/web/...". */
async function spRestFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const host = sharePointHost();
  const sitePath = (process.env.SHAREPOINT_SITE_PATH?.trim() || "/sites/jobtravelerphotos").replace(/\/$/, "");
  const token = await getAccessToken(`https://${host}/.default`);
  for (let attempt = 1; ; attempt++) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("Accept", "application/json;odata=nometadata");
    const url = `https://${host}${sitePath.startsWith("/") ? sitePath : `/${sitePath}`}${path}`;
    const res = await fetch(url, { ...init, headers, signal: timeoutSignal(METADATA_TIMEOUT_MS) });
    if ((res.status === 429 || res.status === 503) && attempt < 5) {
      const waitMs = retryAfterMs(res, attempt);
      await res.text().catch(() => "");
      await sleep(waitMs);
      continue;
    }
    return res;
  }
}

let cachedLibraryRoot: string | null = null;

/** Server-relative URL of the library root, e.g. "/sites/jobtravelerphotos/Documents". */
async function libraryRootPath(): Promise<string> {
  if (cachedLibraryRoot) return cachedLibraryRoot;
  const driveId = await resolveDrive();
  const res = await graphFetchWithRetry(`/drives/${driveId}?$select=webUrl`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to read library URL (${res.status}): ${text.slice(0, 200)}`);
  }
  const { webUrl } = (await res.json()) as { webUrl: string };
  cachedLibraryRoot = decodeURIComponent(new URL(webUrl).pathname).replace(/\/$/, "");
  return cachedLibraryRoot;
}

function restLiteral(value: string): string {
  return encodeURIComponent(value.replace(/'/g, "''"));
}

/** Files in a folder that nobody but their checkout holder can see. */
export async function countHiddenCheckouts(folderPath: string): Promise<number> {
  const full = `${await libraryRootPath()}/${folderPath}`;
  const res = await spRestFetch(
    `/_api/web/GetFolderByServerRelativePath(decodedurl='${restLiteral(full)}')` +
      `?$select=ItemCount,Files/Name,Folders/Name&$expand=Files,Folders`,
  );
  if (res.status === 404) {
    await res.text().catch(() => "");
    return 0;
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to read SharePoint folder ${full} (${res.status}): ${text.slice(0, 200)}`);
  }
  const f = (await res.json()) as { ItemCount?: number; Files?: unknown[]; Folders?: unknown[] };
  return Math.max((f.ItemCount ?? 0) - (f.Files?.length ?? 0) - (f.Folders?.length ?? 0), 0);
}

export type HiddenCheckout = { path: string; checkedOutBy: string };

/** All never-checked-in files in the library; null when the app lacks Full Control. */
export async function listHiddenCheckouts(): Promise<HiddenCheckout[] | null> {
  const root = await libraryRootPath();
  const res = await spRestFetch(`/_api/web/GetList('${restLiteral(root)}')/GetCheckedOutFiles()?$expand=CheckedOutBy`);
  if (res.status === 401 || res.status === 403) {
    await res.text().catch(() => "");
    return null;
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to list checked-out files (${res.status}): ${text.slice(0, 200)}`);
  }
  const rows = ((await res.json()) as {
    value?: { ServerRelativePath?: { DecodedUrl?: string }; CheckedOutBy?: { Title?: string } }[];
  }).value ?? [];
  return rows
    .map((r) => ({
      path: (r.ServerRelativePath?.DecodedUrl ?? "").replace(`${root}/`, ""),
      checkedOutBy: r.CheckedOutBy?.Title ?? "unknown",
    }))
    .filter((r) => r.path);
}

/** Take the checkout from whoever holds it, then publish it (needs Full Control). */
export async function takeOverAndCheckIn(path: string, comment: string): Promise<void> {
  const root = await libraryRootPath();
  const full = `${root}/${path}`;
  const take = await spRestFetch(
    `/_api/web/GetList('${restLiteral(root)}')/GetCheckedOutFiles()/GetByPath(decodedurl='${restLiteral(full)}')/TakeOverCheckOut()`,
    { method: "POST" },
  );
  if (!take.ok) {
    const text = await take.text().catch(() => "");
    throw new Error(`Take over checkout failed for ${path} (${take.status}): ${text.slice(0, 200)}`);
  }
  await take.text().catch(() => "");
  const checkin = await spRestFetch(
    `/_api/web/GetFileByServerRelativePath(decodedurl='${restLiteral(full)}')/CheckIn(comment='${restLiteral(comment)}',checkintype=1)`,
    { method: "POST" },
  );
  if (!checkin.ok) {
    const text = await checkin.text().catch(() => "");
    throw new Error(`Check-in failed for ${path} (${checkin.status}): ${text.slice(0, 200)}`);
  }
  await checkin.text().catch(() => "");
}

/** Non-secret status for /health */
export function getSharePointEnvStatus(): {
  azureTenantSet: boolean;
  azureClientSet: boolean;
  azureSecretSet: boolean;
  azureCertSet: boolean;
  azureCredentialMode: "secret" | "certificate" | "managed-identity" | "none";
  siteIdSet: boolean;
  siteHostname: string;
  sitePath: string;
} {
  return {
    azureTenantSet: Boolean(process.env.AZURE_TENANT_ID?.trim()),
    azureClientSet: Boolean(process.env.AZURE_CLIENT_ID?.trim()),
    azureSecretSet: Boolean(process.env.AZURE_CLIENT_SECRET?.trim()),
    azureCertSet: hasCertificateConfigured(),
    azureCredentialMode: getAzureCredentialMode(),
    siteIdSet: Boolean(process.env.SHAREPOINT_SITE_ID?.trim()),
    siteHostname:
      process.env.SHAREPOINT_SITE_HOSTNAME?.trim() || "aceelectronics.sharepoint.us",
    sitePath: process.env.SHAREPOINT_SITE_PATH?.trim() || "/sites/jobtravelerphotos",
  };
}

/** Connectivity check: token → site → drive (and optional tiny upload). */
export async function probeSharePointAccess(options?: {
  uploadTest?: boolean;
}): Promise<{
  ok: boolean;
  credentialMode: "secret" | "certificate" | "managed-identity" | "none";
  siteId?: string;
  driveId?: string;
  uploadPath?: string;
  error?: string;
}> {
  const credentialMode = getAzureCredentialMode();
  try {
    await getAccessToken();
    const siteId = await resolveSiteId();
    const driveId = await resolveDriveId(siteId);

    let uploadPath: string | undefined;
    if (options?.uploadTest) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const result = await uploadFileToSharePoint(
        "_ImageFlowProbe",
        "Testing",
        "PROBE",
        `probe-${stamp}.txt`,
        Buffer.from(`ImageFlow SharePoint probe ${stamp}\n`, "utf8"),
      );
      uploadPath = result.path;
    }

    return { ok: true, credentialMode, siteId, driveId, uploadPath };
  } catch (err) {
    return {
      ok: false,
      credentialMode,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
