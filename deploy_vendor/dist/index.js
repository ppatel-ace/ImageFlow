var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server/env.ts
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
function loadEnvFile(fileName = ".env") {
  const filePath = resolve(process.cwd(), fileName);
  if (!existsSync(filePath)) return;
  const text2 = readFileSync(filePath, "utf8");
  for (const rawLine of text2.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq2 = line.indexOf("=");
    if (eq2 <= 0) continue;
    const key = line.slice(0, eq2).trim();
    if (!key || process.env[key] !== void 0) continue;
    let value = line.slice(eq2 + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
function isSsoEnabled() {
  const flag = process.env.ENABLE_SSO?.trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "on" || flag === "yes";
}

// server/index.ts
import express from "express";

// server/routes.ts
import { createServer } from "http";
import multer from "multer";

// server/sftpImport.ts
import SftpClient from "ssh2-sftp-client";
import { writeFileSync, mkdirSync, existsSync as existsSync2 } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

// server/integrations.ts
var IntegrationDisabledError = class extends Error {
  constructor(integration, message) {
    super(message ?? `${integration} is disabled`);
    this.integration = integration;
    this.name = "IntegrationDisabledError";
  }
  status = 503;
  code = "INTEGRATION_DISABLED";
};
function integrationDisabledPayload(integration, message) {
  return {
    error: message ?? `${integration} is disabled`,
    code: "INTEGRATION_DISABLED",
    integration
  };
}
function parseExplicitFlag(value) {
  const flag = value?.trim().toLowerCase();
  if (!flag) return null;
  if (flag === "1" || flag === "true" || flag === "on" || flag === "yes") return true;
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return null;
}
function isProductionEnv(env = process.env) {
  return (env.NODE_ENV || "").trim() === "production";
}
function isJobEnabled(name, env = process.env) {
  const explicit = parseExplicitFlag(env[name]);
  if (explicit !== null) return explicit;
  return !isProductionEnv(env);
}
function isIntegrationEnabled(name, credentialsPresent, env = process.env) {
  const explicit = parseExplicitFlag(env[name]);
  if (explicit !== null) return explicit;
  if (isProductionEnv(env)) return credentialsPresent;
  return true;
}

// server/sftpImport.ts
var DEFAULT_REMOTE_DIRS = ["/mnt/sage", "/mnt/import"];
var OPEN_ORDER_PATTERN = /^open\s*order\s*all\s*qty\s*only[_-\s].+\.xlsx$/i;
function resolveSftpPassword() {
  const b64 = process.env.SFTP_PASSWORD_B64?.trim();
  if (b64) {
    try {
      return Buffer.from(b64, "base64").toString("utf8");
    } catch {
      throw new Error("SFTP_PASSWORD_B64 is not valid base64");
    }
  }
  const plain = process.env.SFTP_PASSWORD;
  if (!plain) return void 0;
  const escapeMode = process.env.SFTP_PASSWORD_DOLLAR_ESCAPE?.trim().toLowerCase();
  if (escapeMode === "off" || escapeMode === "false" || escapeMode === "0") {
    return plain;
  }
  if (plain.includes("$") && !plain.includes("$$")) {
    return plain.replace(/\$/g, "$$$$");
  }
  return plain;
}
function sftpCredentialsPresent() {
  return Boolean(
    process.env.SFTP_HOST?.trim() && process.env.SFTP_USER?.trim() && resolveSftpPassword()
  );
}
function isExcelSftpIntegrationEnabled() {
  const flag = process.env.ENABLE_EXCEL_SFTP_SYNC?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return isIntegrationEnabled("ENABLE_EXCEL_SFTP_SYNC", sftpCredentialsPresent());
}
function isExcelSftpSyncAvailable() {
  if (!isExcelSftpIntegrationEnabled()) return false;
  return sftpCredentialsPresent();
}
function getSftpEnvStatus() {
  const resolved = resolveSftpPassword();
  return {
    configured: isExcelSftpSyncAvailable(),
    host: Boolean(process.env.SFTP_HOST?.trim()),
    user: Boolean(process.env.SFTP_USER?.trim()),
    password: Boolean(resolved),
    passwordSource: process.env.SFTP_PASSWORD_B64?.trim() ? "b64" : process.env.SFTP_PASSWORD ? "plain" : "none",
    passwordLength: resolved?.length ?? 0,
    passwordDollarCount: (resolved?.match(/\$/g) || []).length,
    port: process.env.SFTP_PORT?.trim() || "22",
    remoteDirs: process.env.SFTP_REMOTE_DIRS?.trim() || "/mnt/sage,/mnt/import",
    enableFlag: process.env.ENABLE_EXCEL_SFTP_SYNC?.trim() || null
  };
}
function getSftpConfig() {
  const host = process.env.SFTP_HOST?.trim();
  const user = process.env.SFTP_USER?.trim();
  const password = resolveSftpPassword();
  if (!host || !user || !password) {
    throw new Error(
      "SFTP_HOST, SFTP_USER, and SFTP_PASSWORD (or SFTP_PASSWORD_B64) are required"
    );
  }
  const port = parseInt(process.env.SFTP_PORT?.trim() || "22", 10);
  return {
    host,
    port: Number.isFinite(port) ? port : 22,
    username: user,
    password,
    readyTimeout: 2e4,
    tryKeyboard: true
  };
}
function getRemoteDirs() {
  const raw = process.env.SFTP_REMOTE_DIRS?.trim();
  if (!raw) return DEFAULT_REMOTE_DIRS;
  return raw.split(",").map((d) => d.trim()).filter(Boolean);
}
function matchesOpenOrderFile(name) {
  return OPEN_ORDER_PATTERN.test(name);
}
var MONTH_NAMES = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12"
};
function parseEmbeddedDate(name) {
  const textual = name.match(
    /(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/i
  );
  if (textual) {
    const day = textual[1].padStart(2, "0");
    const month = MONTH_NAMES[textual[2].toLowerCase()];
    const year = textual[3];
    if (month) return `${year}${month}${day}`;
  }
  const digits = name.match(/(\d{8}|\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{4})/);
  if (!digits) return null;
  const token = digits[1];
  if (/^\d{8}$/.test(token)) return token;
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token.replace(/-/g, "");
  if (/^\d{2}-\d{2}-\d{4}$/.test(token)) {
    const [mm, dd, yyyy] = token.split("-");
    return `${yyyy}${mm}${dd}`;
  }
  return null;
}
function sortKeyForFile(name, modifyTime) {
  return parseEmbeddedDate(name) || String(modifyTime).padStart(15, "0");
}
function formatFileDate(name, modifyTime) {
  const ymd = parseEmbeddedDate(name);
  if (ymd && ymd.length === 8) {
    return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  }
  return new Date(modifyTime).toISOString().slice(0, 10);
}
async function listMatchingFiles(sftp, remoteDir) {
  try {
    const entries = await sftp.list(remoteDir);
    return entries.filter((entry) => entry.type === "-" && matchesOpenOrderFile(entry.name)).map((entry) => ({
      name: entry.name,
      remotePath: `${remoteDir.replace(/\/$/, "")}/${entry.name}`,
      modifyTime: entry.modifyTime || 0,
      size: entry.size || 0
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[sftp] Could not list ${remoteDir}: ${message}`);
    return [];
  }
}
async function checkForNewExcelFileViaSftp() {
  if (!isExcelSftpSyncAvailable()) {
    return {
      success: false,
      message: "Excel SFTP sync not configured (set SFTP_HOST, SFTP_USER, SFTP_PASSWORD)"
    };
  }
  const sftp = new SftpClient();
  try {
    const config = getSftpConfig();
    await sftp.connect(config);
    const remoteDirs = getRemoteDirs();
    const allFiles = [];
    for (const dir of remoteDirs) {
      const files = await listMatchingFiles(sftp, dir);
      allFiles.push(...files);
    }
    if (allFiles.length === 0) {
      return {
        success: false,
        message: `No Open Order All Qty Only Excel files found in ${remoteDirs.join(" or ")}`
      };
    }
    allFiles.sort(
      (a, b) => sortKeyForFile(b.name, b.modifyTime).localeCompare(sortKeyForFile(a.name, a.modifyTime))
    );
    const latest = allFiles[0];
    const buffer = await sftp.get(latest.remotePath);
    const __filename2 = fileURLToPath(import.meta.url);
    const __dirname2 = dirname(__filename2);
    const assetsDir = join(__dirname2, "..", "attached_assets");
    if (!existsSync2(assetsDir)) {
      mkdirSync(assetsDir, { recursive: true });
    }
    const newFileName = `OpenOrdersAllQtyOnly_${Date.now()}.xlsx`;
    writeFileSync(join(assetsDir, newFileName), buffer);
    console.log(
      `[sftp] Downloaded ${latest.name} from ${latest.remotePath} \u2192 ${newFileName} (${buffer.length} bytes)`
    );
    return {
      success: true,
      message: `Excel file ${latest.name} successfully downloaded via SFTP`,
      fileName: newFileName,
      fileDate: formatFileDate(latest.name, latest.modifyTime),
      originalFileName: latest.name
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("[sftp] Error downloading Excel file:", errorMessage);
    return {
      success: false,
      message: errorMessage,
      error: errorMessage
    };
  } finally {
    try {
      await sftp.end();
    } catch {
    }
  }
}

// server/excelSync.ts
function isExcelSyncAvailable() {
  return isExcelSftpSyncAvailable();
}
async function checkForNewExcelFile() {
  if (!isExcelSftpSyncAvailable()) {
    const host = Boolean(process.env.SFTP_HOST?.trim());
    const user = Boolean(process.env.SFTP_USER?.trim());
    const password = Boolean(process.env.SFTP_PASSWORD);
    const missing = [
      !host && "SFTP_HOST",
      !user && "SFTP_USER",
      !password && "SFTP_PASSWORD"
    ].filter(Boolean);
    return {
      success: false,
      message: missing.length > 0 ? `Excel SFTP sync not configured \u2014 missing in the container: ${missing.join(", ")}. In Portainer these must be listed under the service environment (redeploy the updated docker-compose.yml).` : "Excel SFTP sync is disabled (ENABLE_EXCEL_SFTP_SYNC=false)."
    };
  }
  const result = await checkForNewExcelFileViaSftp();
  if (result.success) {
    return { ...result, source: "sftp" };
  }
  return result;
}

// server/sharepoint.ts
import { createHash, createSign, randomUUID, X509Certificate } from "crypto";
import { existsSync as existsSync3, readFileSync as readFileSync2 } from "fs";
var tokenCaches = /* @__PURE__ */ new Map();
var GRAPH_SCOPE = "https://graph.microsoft.us/.default";
var cachedSiteId = null;
var cachedDriveId = null;
var GRAPH_BASE = "https://graph.microsoft.us/v1.0";
var TOKEN_URL_BASE = "https://login.microsoftonline.us";
var CLIENT_ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
function sanitizePathSegment(value) {
  let name = value.replace(/[<>:"/\\|?*#%\x00-\x1f]/g, "_").replace(/\s+/g, " ").trim();
  name = name.replace(/^[.\s]+|[.\s]+$/g, "");
  if (!name) name = "_";
  return name;
}
function requireEnv(name) {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}
function base64Url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeBase64Env(name) {
  const raw = requireEnv(name);
  try {
    return Buffer.from(raw, "base64");
  } catch {
    throw new Error(`Invalid base64 in ${name}`);
  }
}
function hasCertificateConfigured() {
  return Boolean(
    process.env.AZURE_CLIENT_CERT_PEM_BASE64?.trim() || process.env.AZURE_CLIENT_CERT_PATH?.trim()
  );
}
function loadClientCertificate() {
  let certRaw;
  let keyPem;
  const pemB64 = process.env.AZURE_CLIENT_CERT_PEM_BASE64?.trim();
  if (pemB64) {
    certRaw = decodeBase64Env("AZURE_CLIENT_CERT_PEM_BASE64");
    keyPem = decodeBase64Env("AZURE_CLIENT_CERT_KEY_BASE64").toString("utf8");
  } else {
    const certPath = requireEnv("AZURE_CLIENT_CERT_PATH");
    const keyPath = process.env.AZURE_CLIENT_CERT_KEY_PATH?.trim() || certPath.replace(/\.(pem|cer|crt)$/i, ".key");
    if (!existsSync3(certPath)) {
      throw new Error(`AZURE_CLIENT_CERT_PATH not found: ${certPath}`);
    }
    if (!existsSync3(keyPath)) {
      throw new Error(`Private key not found: ${keyPath}`);
    }
    certRaw = readFileSync2(certPath);
    keyPem = readFileSync2(keyPath, "utf8");
  }
  const x509 = new X509Certificate(certRaw);
  const x5tS256 = base64Url(createHash("sha256").update(x509.raw).digest());
  return { privateKeyPem: keyPem, x5tS256 };
}
function buildClientAssertion(tokenUrl, clientId) {
  const { privateKeyPem, x5tS256 } = loadClientCertificate();
  const now = Math.floor(Date.now() / 1e3);
  const header = base64Url(
    Buffer.from(
      JSON.stringify({
        alg: "RS256",
        typ: "JWT",
        "x5t#S256": x5tS256
      })
    )
  );
  const payload = base64Url(
    Buffer.from(
      JSON.stringify({
        aud: tokenUrl,
        iss: clientId,
        sub: clientId,
        jti: randomUUID(),
        nbf: now - 60,
        exp: now + 600
      })
    )
  );
  const data = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(data);
  signer.end();
  const signature = base64Url(signer.sign(privateKeyPem));
  return `${data}.${signature}`;
}
function sharePointUsesManagedIdentity(env = process.env) {
  const raw = (env.SHAREPOINT_AUTH_MODE || "").trim().toLowerCase();
  return raw === "managed-identity" || raw === "managed_identity";
}
function sharePointCredentialsPresent() {
  if (sharePointUsesManagedIdentity()) {
    const flag = process.env.ENABLE_SHAREPOINT?.trim().toLowerCase();
    return flag === "1" || flag === "true" || flag === "on" || flag === "yes";
  }
  return Boolean(
    process.env.AZURE_TENANT_ID?.trim() && process.env.AZURE_CLIENT_ID?.trim() && getAzureCredentialMode() !== "none"
  );
}
function isSharePointIntegrationEnabled() {
  const flag = process.env.ENABLE_SHAREPOINT?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return isIntegrationEnabled("ENABLE_SHAREPOINT", sharePointCredentialsPresent());
}
function getAzureCredentialMode() {
  if (sharePointUsesManagedIdentity()) return "managed-identity";
  const secret = process.env.AZURE_CLIENT_SECRET?.trim();
  const secretLooksLikeGuidOnly = !!secret && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(secret);
  if (secret && !secretLooksLikeGuidOnly) return "secret";
  if (hasCertificateConfigured()) return "certificate";
  return "none";
}
function applyClientCredential(params, tokenUrl, clientId) {
  const secret = process.env.AZURE_CLIENT_SECRET?.trim();
  const secretLooksLikeGuidOnly = !!secret && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(secret);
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
      "AZURE_CLIENT_SECRET looks like a Secret ID (GUID), not the secret Value. Delete AZURE_CLIENT_SECRET in Portainer and use certificate auth (AZURE_CLIENT_CERT_PEM_BASE64 + AZURE_CLIENT_CERT_KEY_BASE64)."
    );
  }
  throw new Error(
    "Missing Azure credentials: set AZURE_CLIENT_CERT_PEM_BASE64 + AZURE_CLIENT_CERT_KEY_BASE64 (Portainer), or AZURE_CLIENT_CERT_PATH (+ key), or AZURE_CLIENT_SECRET (secret Value, not Secret ID)."
  );
}
function sitesPermissionHint(status, body) {
  if (status !== 403 && status !== 401) return "";
  return ` Azure app lacks SharePoint access. Fix (GCC High admin): (1) App registration \u2192 API permissions \u2192 Microsoft Graph application Sites.Selected (or Sites.ReadWrite.All) + admin consent. (2) Grant that app Write on the site (Grant-PnPAzureADAppSitePermission / Graph site permissions). (3) Prefer setting SHAREPOINT_SITE_ID so the app skips site hostname lookup (Sites.Selected often returns 403 on /sites/{host}:{path}). Graph detail: ${body.slice(0, 180)}`;
}
async function getAccessToken(scope = GRAPH_SCOPE) {
  if (!isSharePointIntegrationEnabled()) {
    throw new IntegrationDisabledError("sharepoint", "SharePoint is disabled");
  }
  const cached2 = tokenCaches.get(scope);
  if (cached2 && cached2.expiresAt > Date.now() + 6e4) {
    return cached2.accessToken;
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
      expiresAt: result.expiresOnTimestamp
    });
    return result.token;
  }
  const tenantId = requireEnv("AZURE_TENANT_ID");
  const clientId = requireEnv("AZURE_CLIENT_ID");
  const tokenUrl = `${TOKEN_URL_BASE}/${tenantId}/oauth2/v2.0/token`;
  const params = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    scope
  });
  applyClientCredential(params, tokenUrl, clientId);
  const tokenController = new AbortController();
  const tokenTimer = setTimeout(() => tokenController.abort(), 3e4);
  let res;
  try {
    res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      signal: tokenController.signal
    });
  } catch (err) {
    const name = err && typeof err === "object" ? err.name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error("Azure token request timed out after 30000ms");
    }
    throw err;
  } finally {
    clearTimeout(tokenTimer);
  }
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(`Azure token request failed (${res.status}): ${text2.slice(0, 300)}`);
  }
  const data = await res.json();
  if (!data.access_token) {
    throw new Error("Azure token response missing access_token");
  }
  tokenCaches.set(scope, {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1e3
  });
  return data.access_token;
}
var METADATA_TIMEOUT_MS = 3e4;
var CONTENT_TIMEOUT_MS = 12e4;
var SIMPLE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
var UPLOAD_CHUNK_BYTES = 320 * 1024 * 16;
var MAX_GRAPH_ATTEMPTS = 3;
var ensuredFolders = /* @__PURE__ */ new Set();
function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}
function sleep(ms) {
  return new Promise((resolve2) => setTimeout(resolve2, ms));
}
function isBinaryBody(body) {
  return typeof Buffer !== "undefined" && (body instanceof Buffer || body instanceof Uint8Array);
}
function isAbortError(err) {
  if (!err || typeof err !== "object") return false;
  const name = err.name;
  return name === "AbortError" || name === "TimeoutError";
}
function retryAfterMs(res, attempt) {
  const raw = res.headers.get("Retry-After");
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed >= 0) return Math.min(parsed * 1e3, 15e3);
  return Math.min(1e3 * 2 ** (attempt - 1), 8e3);
}
async function graphFetch(path3, init = {}) {
  const { timeoutMs = METADATA_TIMEOUT_MS, signal: userSignal, ...rest } = init;
  const token = await getAccessToken();
  const url = path3.startsWith("http") ? path3 : `${GRAPH_BASE}${path3}`;
  const headers = new Headers(rest.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (!headers.has("Content-Type") && rest.body && !isBinaryBody(rest.body)) {
    headers.set("Content-Type", "application/json");
  }
  const signal = userSignal ?? timeoutSignal(timeoutMs);
  return fetch(url, { ...rest, headers, signal });
}
async function graphFetchWithRetry(path3, init = {}, maxAttempts = MAX_GRAPH_ATTEMPTS) {
  let lastAbort = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await graphFetch(path3, init);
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
        await sleep(1e3 * attempt);
        continue;
      }
      if (isAbortError(err)) {
        throw new Error(
          `SharePoint request timed out after ${init.timeoutMs ?? METADATA_TIMEOUT_MS}ms`
        );
      }
      throw err;
    }
  }
  throw lastAbort ?? new Error("SharePoint request failed");
}
async function resolveSiteId() {
  if (cachedSiteId) return cachedSiteId;
  const configured = process.env.SHAREPOINT_SITE_ID?.trim();
  if (configured) {
    const res2 = await graphFetchWithRetry(`/sites/${configured}`);
    if (!res2.ok) {
      const text2 = await res2.text().catch(() => "");
      throw new Error(
        `SHAREPOINT_SITE_ID is set but not accessible (${res2.status}).` + sitesPermissionHint(res2.status, text2)
      );
    }
    cachedSiteId = configured;
    return cachedSiteId;
  }
  const hostname = process.env.SHAREPOINT_SITE_HOSTNAME?.trim() || "aceelectronics.sharepoint.us";
  const sitePath = process.env.SHAREPOINT_SITE_PATH?.trim() || "/sites/jobtravelerphotos";
  const normalizedPath = sitePath.startsWith("/") ? sitePath : `/${sitePath}`;
  const res = await graphFetchWithRetry(
    `/sites/${encodeURIComponent(hostname)}:${normalizedPath}`
  );
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(
      `Failed to resolve SharePoint site (${res.status}).` + sitesPermissionHint(res.status, text2) + (statusIsAccessDenied(res.status) ? ` Set SHAREPOINT_SITE_ID to the full Graph site id for ${hostname}${normalizedPath}.` : ` Raw: ${text2.slice(0, 200)}`)
    );
  }
  const site = await res.json();
  if (!site.id) throw new Error("SharePoint site response missing id");
  cachedSiteId = site.id;
  return cachedSiteId;
}
function statusIsAccessDenied(status) {
  return status === 401 || status === 403;
}
async function resolveDriveId(siteId) {
  if (cachedDriveId) return cachedDriveId;
  const configured = process.env.SHAREPOINT_DRIVE_ID?.trim();
  if (configured) {
    cachedDriveId = configured;
    return cachedDriveId;
  }
  const res = await graphFetchWithRetry(`/sites/${siteId}/drive`);
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(
      `Failed to resolve default drive (${res.status}).` + sitesPermissionHint(res.status, text2)
    );
  }
  const drive = await res.json();
  if (!drive.id) throw new Error("SharePoint drive response missing id");
  cachedDriveId = drive.id;
  return cachedDriveId;
}
function driveItemPath(segments) {
  return segments.map(encodeURIComponent).join("/");
}
async function ensureFolderPath(driveId, folderPath) {
  const cacheKey = `${driveId}:${folderPath}`;
  if (ensuredFolders.has(cacheKey)) return;
  const parts = folderPath.split("/").filter(Boolean);
  const leafProbe = await graphFetchWithRetry(
    `/drives/${driveId}/root:/${driveItemPath(parts)}`
  );
  if (leafProbe.ok) {
    await leafProbe.text().catch(() => "");
    ensuredFolders.add(cacheKey);
    return;
  }
  await leafProbe.text().catch(() => "");
  const built = [];
  for (const part of parts) {
    const parentSegments = [...built];
    built.push(part);
    const probe = await graphFetchWithRetry(
      `/drives/${driveId}/root:/${driveItemPath(built)}`
    );
    if (probe.ok) continue;
    if (probe.status !== 404) {
      const text2 = await probe.text().catch(() => "");
      throw new Error(
        `Failed to check folder ${built.join("/")} (${probe.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(probe.status, text2)
      );
    }
    const createUrl = parentSegments.length === 0 ? `/drives/${driveId}/root/children` : `/drives/${driveId}/root:/${driveItemPath(parentSegments)}:/children`;
    const createRes = await graphFetchWithRetry(createUrl, {
      method: "POST",
      body: JSON.stringify({
        name: part,
        folder: {},
        "@microsoft.graph.conflictBehavior": "fail"
      })
    });
    if (!createRes.ok && createRes.status !== 409) {
      const text2 = await createRes.text().catch(() => "");
      throw new Error(
        `Failed to create folder ${part} (${createRes.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(createRes.status, text2)
      );
    }
  }
  ensuredFolders.add(cacheKey);
}
async function getDriveItemInfo(driveId, itemPath) {
  const segments = itemPath.split("/").filter(Boolean);
  const res = await graphFetchWithRetry(
    `/drives/${driveId}/root:/${driveItemPath(segments)}`
  );
  if (res.status === 404) {
    await res.text().catch(() => "");
    return null;
  }
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(
      `Failed to look up SharePoint item ${itemPath} (${res.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(res.status, text2)
    );
  }
  const data = await res.json();
  if (!data.id) return null;
  return { id: data.id, webUrl: data.webUrl };
}
var SharePointCheckinError = class extends Error {
  constructor(message, itemId, path3, webUrl) {
    super(message);
    this.itemId = itemId;
    this.path = path3;
    this.webUrl = webUrl;
    this.name = "SharePointCheckinError";
  }
};
var PUBLICATION_SELECT = "$select=id,name,webUrl,publication,lastModifiedBy";
async function getItemPublication(driveId, itemId) {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}?${PUBLICATION_SELECT}`);
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(
      `Failed to read SharePoint item ${itemId} (${res.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(res.status, text2)
    );
  }
  return await res.json();
}
function isCheckedOut(item) {
  return item.publication?.level === "checkout";
}
async function checkInAndVerify(driveId, itemId, comment) {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}/checkin`, {
    method: "POST",
    body: JSON.stringify({ comment, checkInAs: "published" })
  });
  const checkinDetail = res.ok ? "" : `check-in returned ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
  if (res.ok) await res.text().catch(() => "");
  const item = await getItemPublication(driveId, itemId);
  if (!isCheckedOut(item)) return { webUrl: item.webUrl };
  throw new Error(
    `SharePoint file is still checked out after check-in` + (checkinDetail ? ` (${checkinDetail})` : "") + `. Check the library's required columns / check-in permissions.` + (res.status === 401 || res.status === 403 ? sitesPermissionHint(res.status, checkinDetail) : "")
  );
}
async function releaseBeforeOverwrite(driveId, itemId, comment) {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}/checkin`, {
    method: "POST",
    body: JSON.stringify({ comment, checkInAs: "published" })
  });
  await res.text().catch(() => "");
}
async function checkoutDriveItem(driveId, itemId) {
  const res = await graphFetchWithRetry(`/drives/${driveId}/items/${itemId}/checkout`, {
    method: "POST"
  });
  if (res.ok) return;
  const text2 = await res.text().catch(() => "");
  if (res.status === 400 || res.status === 409 || /already checked out|checked.?out/i.test(text2)) {
    return;
  }
  throw new Error(
    `SharePoint check-out failed (${res.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(res.status, text2)
  );
}
async function prepareExistingItemForOverwrite(driveId, folderPath, fileName) {
  const existing = await getDriveItemInfo(driveId, `${folderPath}/${fileName}`);
  if (!existing?.id) return null;
  await releaseBeforeOverwrite(
    driveId,
    existing.id,
    `ImageFlow release before overwrite: ${fileName}`
  );
  await checkoutDriveItem(driveId, existing.id);
  return existing.id;
}
function lockedByOtherMessage(fileName, folderPath, detail) {
  return new Error(
    `SharePoint file "${folderPath}/${fileName}" is checked out by another user. Open the file in SharePoint, Check In (or Discard Check Out), then try Upload again. (${detail.slice(0, 200)})`
  );
}
async function putSimpleContent(driveId, folderPath, fileName, fileBuffer) {
  const uploadPath = `/drives/${driveId}/root:/${driveItemPath([
    ...folderPath.split("/").filter(Boolean),
    fileName
  ])}:/content`;
  const uploadRes = await graphFetchWithRetry(uploadPath, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: fileBuffer,
    timeoutMs: CONTENT_TIMEOUT_MS
  });
  if (!uploadRes.ok) {
    const text2 = await uploadRes.text().catch(() => "");
    throw new Error(
      `SharePoint upload failed (${uploadRes.status}): ${text2.slice(0, 300)}` + sitesPermissionHint(uploadRes.status, text2)
    );
  }
  const uploaded = await uploadRes.json().catch(() => ({}));
  if (uploaded.id) return { id: uploaded.id, webUrl: uploaded.webUrl };
  const lookedUp = await getDriveItemInfo(driveId, `${folderPath}/${fileName}`);
  if (lookedUp?.id) return lookedUp;
  throw new Error(`SharePoint upload succeeded but returned no item id for ${fileName}`);
}
async function putSessionChunk(uploadUrl, chunk, offset, total) {
  const end = offset + chunk.length - 1;
  let lastAbort = null;
  for (let attempt = 1; attempt <= MAX_GRAPH_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Length": String(chunk.length),
          "Content-Range": `bytes ${offset}-${end}/${total}`
        },
        body: chunk,
        signal: timeoutSignal(CONTENT_TIMEOUT_MS)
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
        await sleep(1e3 * attempt);
        continue;
      }
      if (isAbortError(err)) {
        throw new Error(
          `SharePoint chunk upload timed out after ${CONTENT_TIMEOUT_MS}ms (bytes ${offset}-${end})`
        );
      }
      throw err;
    }
  }
  throw lastAbort ?? new Error("SharePoint chunk upload failed");
}
async function putViaUploadSession(driveId, folderPath, fileName, fileBuffer) {
  const itemPath = driveItemPath([
    ...folderPath.split("/").filter(Boolean),
    fileName
  ]);
  const sessionRes = await graphFetchWithRetry(
    `/drives/${driveId}/root:/${itemPath}:/createUploadSession`,
    {
      method: "POST",
      body: JSON.stringify({
        item: {
          "@microsoft.graph.conflictBehavior": "replace",
          name: fileName
        }
      })
    }
  );
  if (!sessionRes.ok) {
    const text2 = await sessionRes.text().catch(() => "");
    throw new Error(
      `SharePoint upload session failed (${sessionRes.status}): ${text2.slice(0, 300)}` + sitesPermissionHint(sessionRes.status, text2)
    );
  }
  const session = await sessionRes.json();
  if (!session.uploadUrl) {
    throw new Error("SharePoint upload session missing uploadUrl");
  }
  let offset = 0;
  let lastItem = null;
  while (offset < fileBuffer.length) {
    const endExclusive = Math.min(offset + UPLOAD_CHUNK_BYTES, fileBuffer.length);
    const chunk = fileBuffer.subarray(offset, endExclusive);
    const chunkRes = await putSessionChunk(
      session.uploadUrl,
      chunk,
      offset,
      fileBuffer.length
    );
    if (chunkRes.status === 200 || chunkRes.status === 201) {
      const uploaded = await chunkRes.json().catch(() => ({}));
      if (uploaded.id) lastItem = { id: uploaded.id, webUrl: uploaded.webUrl };
    } else if (chunkRes.status === 202) {
      await chunkRes.text().catch(() => "");
    } else {
      const text2 = await chunkRes.text().catch(() => "");
      throw new Error(
        `SharePoint chunk upload failed (${chunkRes.status}) at byte ${offset}: ${text2.slice(0, 300)}` + sitesPermissionHint(chunkRes.status, text2)
      );
    }
    offset = endExclusive;
  }
  if (lastItem?.id) return lastItem;
  const lookedUp = await getDriveItemInfo(driveId, `${folderPath}/${fileName}`);
  if (lookedUp?.id) return lookedUp;
  throw new Error(`SharePoint upload session finished but item ${fileName} was not found`);
}
async function putFileContent(driveId, folderPath, fileName, fileBuffer) {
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
async function uploadFileToSharePoint(customerName, dept, workOrderNumber, fileName, fileBuffer) {
  const folderPath = [dept, customerName, workOrderNumber].map(sanitizePathSegment).join("/");
  return uploadFileToSharePointFolder(folderPath, sanitizePathSegment(fileName), fileBuffer);
}
async function uploadFileToSharePointFolder(folderPath, sanitizedFile, fileBuffer) {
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
  let lockedRetry = false;
  let uploaded;
  try {
    uploaded = await putFileContent(driveId, folderPath, sanitizedFile, fileBuffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/423|resourceLocked|resourceCheckedOut|checked-out by another/i.test(msg)) {
      lockedRetry = true;
      console.warn(
        `[sharepoint] PUT locked for "${sanitizedFile}", retrying after check-in/check-out`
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
        `SharePoint upload of ${sanitizedFile} did not return an item id; cannot check in`
      );
    }
    uploaded = lookedUp;
  }
  const putMs = lap();
  const itemPath = `${folderPath}/${sanitizedFile}`;
  let checkedIn;
  try {
    checkedIn = await checkInAndVerify(driveId, uploaded.id, `ImageFlow upload: ${sanitizedFile}`);
  } catch (err) {
    throw new SharePointCheckinError(
      err instanceof Error ? err.message : String(err),
      uploaded.id,
      itemPath,
      uploaded.webUrl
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
      lockedRetry
    }
  };
}
async function resolveDrive() {
  await getAccessToken();
  const siteId = await resolveSiteId();
  return resolveDriveId(siteId);
}
async function retryCheckIn(itemId, itemPath) {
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
async function lookupSharePointFile(itemPath) {
  const driveId = await resolveDrive();
  const segments = itemPath.split("/").filter(Boolean);
  const res = await graphFetchWithRetry(`/drives/${driveId}/root:/${driveItemPath(segments)}?${PUBLICATION_SELECT}`);
  if (res.status === 404) {
    await res.text().catch(() => "");
    return null;
  }
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(`Failed to look up SharePoint item ${itemPath} (${res.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(res.status, text2));
  }
  const item = await res.json();
  return { id: item.id, webUrl: item.webUrl, checkedOut: isCheckedOut(item) };
}
async function checkInAnyCheckout(itemId, comment) {
  const driveId = await resolveDrive();
  return checkInAndVerify(driveId, itemId, comment);
}
async function listChildrenByPath(folderPath) {
  const driveId = await resolveDrive();
  const segments = folderPath.split("/").filter(Boolean);
  const select = "$select=id,name,webUrl,folder,file,publication,lastModifiedBy&$top=200";
  let url = segments.length === 0 ? `/drives/${driveId}/root/children?${select}` : `/drives/${driveId}/root:/${driveItemPath(segments)}:/children?${select}`;
  const out = [];
  while (url) {
    const res = await graphFetchWithRetry(url);
    if (res.status === 404) {
      await res.text().catch(() => "");
      return [];
    }
    if (!res.ok) {
      const text2 = await res.text().catch(() => "");
      throw new Error(`Failed to list SharePoint folder ${folderPath} (${res.status}): ${text2.slice(0, 200)}` + sitesPermissionHint(res.status, text2));
    }
    const page = await res.json();
    out.push(...page.value ?? []);
    url = page["@odata.nextLink"] ?? null;
  }
  return out;
}
async function listSharePointSubfolders(folderPath) {
  return (await listChildrenByPath(folderPath)).filter((c) => c.folder).map((c) => c.name);
}
async function checkInFolderCheckouts(folderPath) {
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
      if (result.errors.length < 10) result.errors.push(`${child.name}: ${err.message.slice(0, 200)}`);
    }
  }
  return result;
}
async function renameSharePointFolder(folderPath, newName) {
  const driveId = await resolveDrive();
  const segments = folderPath.split("/").filter(Boolean);
  const res = await graphFetchWithRetry(`/drives/${driveId}/root:/${driveItemPath(segments)}`, {
    method: "PATCH",
    body: JSON.stringify({ name: newName, "@microsoft.graph.conflictBehavior": "fail" })
  });
  if (!res.ok) {
    const text2 = await res.text().catch(() => "");
    throw new Error(`Failed to rename ${folderPath} \u2192 ${newName} (${res.status}): ${text2.slice(0, 200)}`);
  }
  await res.text().catch(() => "");
  for (const key of Array.from(ensuredFolders)) {
    if (key.includes(`:${folderPath}`)) ensuredFolders.delete(key);
  }
}
function isCheckedOutByApp(item) {
  if (!isCheckedOut(item)) return false;
  const clientId = process.env.AZURE_CLIENT_ID?.trim().toLowerCase();
  const appId = item.lastModifiedBy?.application?.id?.toLowerCase();
  return Boolean(clientId && appId && appId === clientId);
}
function emptySweep() {
  return { scanned: 0, checkedOutByApp: 0, checkedIn: 0, failed: 0, errors: [] };
}
async function mapLimit(items, limit, fn) {
  let index2 = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index2 < items.length) {
      const next = items[index2++];
      await fn(next);
    }
  });
  await Promise.all(workers);
}
async function sweepItem(driveId, item, result) {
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
async function sweepPathsCheckedOutByApp(paths) {
  const driveId = await resolveDrive();
  const result = emptySweep();
  await mapLimit(Array.from(new Set(paths)), 4, async (itemPath) => {
    const segments = itemPath.split("/").filter(Boolean);
    const res = await graphFetchWithRetry(
      `/drives/${driveId}/root:/${driveItemPath(segments)}?${PUBLICATION_SELECT}`
    );
    if (!res.ok) {
      await res.text().catch(() => "");
      return;
    }
    await sweepItem(driveId, await res.json(), result);
  });
  return result;
}
async function sweepTreeCheckedOutByApp() {
  const driveId = await resolveDrive();
  const result = emptySweep();
  const folders = [`/drives/${driveId}/root/children`];
  const select = "$select=id,name,webUrl,folder,file,publication,lastModifiedBy&$top=200";
  while (folders.length > 0) {
    const batch = folders.splice(0, 4);
    await Promise.all(
      batch.map(async (start) => {
        let url = start.includes("?") ? start : `${start}?${select}`;
        while (url) {
          const res = await graphFetchWithRetry(url);
          if (!res.ok) {
            const text2 = await res.text().catch(() => "");
            if (result.errors.length < 10) result.errors.push(`list ${res.status}: ${text2.slice(0, 160)}`);
            return;
          }
          const page = await res.json();
          for (const child of page.value ?? []) {
            if (child.folder) folders.push(`/drives/${driveId}/items/${child.id}/children`);
            else if (child.file) await sweepItem(driveId, child, result);
          }
          url = page["@odata.nextLink"] ?? null;
        }
      })
    );
  }
  return result;
}
function getSharePointEnvStatus() {
  return {
    azureTenantSet: Boolean(process.env.AZURE_TENANT_ID?.trim()),
    azureClientSet: Boolean(process.env.AZURE_CLIENT_ID?.trim()),
    azureSecretSet: Boolean(process.env.AZURE_CLIENT_SECRET?.trim()),
    azureCertSet: hasCertificateConfigured(),
    azureCredentialMode: getAzureCredentialMode(),
    siteIdSet: Boolean(process.env.SHAREPOINT_SITE_ID?.trim()),
    siteHostname: process.env.SHAREPOINT_SITE_HOSTNAME?.trim() || "aceelectronics.sharepoint.us",
    sitePath: process.env.SHAREPOINT_SITE_PATH?.trim() || "/sites/jobtravelerphotos"
  };
}
async function probeSharePointAccess(options) {
  const credentialMode = getAzureCredentialMode();
  try {
    await getAccessToken();
    const siteId = await resolveSiteId();
    const driveId = await resolveDriveId(siteId);
    let uploadPath;
    if (options?.uploadTest) {
      const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
      const result = await uploadFileToSharePoint(
        "_ImageFlowProbe",
        "Testing",
        "PROBE",
        `probe-${stamp}.txt`,
        Buffer.from(`ImageFlow SharePoint probe ${stamp}
`, "utf8")
      );
      uploadPath = result.path;
    }
    return { ok: true, credentialMode, siteId, driveId, uploadPath };
  } catch (err) {
    return {
      ok: false,
      credentialMode,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

// server/pgConfig.ts
import fs from "fs";
import pg from "pg";
var SSL_MODES = ["disable", "require", "verify-ca", "verify-full"];
var trackedPools = /* @__PURE__ */ new Set();
var tokenCache = null;
var credentialKey = null;
var credentialPromise = null;
function trimEnv(env, name) {
  const value = env[name]?.trim();
  return value || void 0;
}
function resolveDatabaseUrlSource(env = process.env) {
  if (trimEnv(env, "DATABASE_URL")) return "DATABASE_URL";
  return null;
}
function resolveDatabaseUrl(env = process.env) {
  const url = trimEnv(env, "DATABASE_URL");
  if (!url) {
    throw new Error("DATABASE_URL must be set");
  }
  return url;
}
function resolveDbAuthMode(env = process.env) {
  const raw = (env.DB_AUTH_MODE || "password").trim().toLowerCase();
  if (raw === "password" || raw === "") return "password";
  if (raw === "azure-identity") return "azure-identity";
  throw new Error('DB_AUTH_MODE must be "password" or "azure-identity"');
}
function parsePostgresUrl(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("Database URL is not a valid postgresql:// URI");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error("Database URL must use the postgresql:// or postgres:// scheme");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!url.hostname || !database) {
    throw new Error("Database URL must include a host and a database name");
  }
  const sslRaw = (url.searchParams.get("sslmode") || "").trim().toLowerCase();
  const sslMode = SSL_MODES.includes(sslRaw) ? sslRaw : void 0;
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    database,
    user: url.username ? decodeURIComponent(url.username) : void 0,
    password: url.password ? decodeURIComponent(url.password) : void 0,
    sslMode
  };
}
function isAzureDatabaseHost(host) {
  const normalized = host.trim().toLowerCase().replace(/\.$/, "");
  return normalized.endsWith(".postgres.database.usgovcloudapi.net") || normalized.endsWith(".postgres.database.windows.net");
}
function resolvePgSslMode(env, connectionString) {
  const explicit = (env.PGSSLMODE || "").trim().toLowerCase();
  if (explicit) {
    if (!SSL_MODES.includes(explicit)) {
      throw new Error(
        `Unsupported PGSSLMODE "${explicit}". Expected disable, require, verify-ca, or verify-full.`
      );
    }
    return explicit;
  }
  const parsed = parsePostgresUrl(connectionString);
  if (parsed.sslMode) return parsed.sslMode;
  if ((env.NODE_ENV || "").trim() === "production" && isAzureDatabaseHost(parsed.host)) {
    return "verify-full";
  }
  return "disable";
}
function buildSslConfig(mode, host, env = process.env) {
  if (mode === "disable") {
    if ((env.NODE_ENV || "").trim() === "production" && (env.PGSSLMODE || "").trim().toLowerCase() === "disable") {
      console.warn("[DB] PGSSLMODE=disable is explicit. TLS is off and certificates are not validated.");
    }
    return false;
  }
  const ssl = {
    rejectUnauthorized: true
  };
  const rootCert = env.PGSSLROOTCERT?.trim();
  if (rootCert) {
    try {
      ssl.ca = fs.readFileSync(rootCert);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[DB] PGSSLROOTCERT could not be read. Continuing without a custom CA. ${message}`);
    }
  }
  if (mode === "verify-ca") {
    ssl.checkServerIdentity = () => void 0;
  } else {
    ssl.servername = host;
  }
  return ssl;
}
function postgresTokenScope(host, env = process.env) {
  const configured = env.AZURE_POSTGRES_SCOPE?.trim();
  if (configured) return configured;
  if (host.endsWith(".usgovcloudapi.net")) {
    return "https://ossrdbms-aad.database.usgovcloudapi.net/.default";
  }
  return "https://ossrdbms-aad.database.windows.net/.default";
}
function postgresAuthorityHost(host, env = process.env) {
  const configured = env.AZURE_AUTHORITY_HOST?.trim();
  if (configured) return configured.replace(/\/$/, "");
  if (host.endsWith(".usgovcloudapi.net")) return "https://login.microsoftonline.us";
  return "https://login.microsoftonline.com";
}
async function acquirePostgresAccessToken(host, env = process.env) {
  const scope = postgresTokenScope(host, env);
  const authorityHost = postgresAuthorityHost(host, env);
  const now = Date.now();
  if (tokenCache && tokenCache.scope === scope && tokenCache.expiresOn - now > 5 * 60 * 1e3) {
    return tokenCache.token;
  }
  if (!credentialPromise || credentialKey !== authorityHost) {
    credentialKey = authorityHost;
    credentialPromise = import("@azure/identity").then(({ DefaultAzureCredential }) => {
      return new DefaultAzureCredential({ authorityHost });
    });
  }
  const credential = await credentialPromise;
  const result = await credential.getToken(scope);
  if (!result?.token) {
    throw new Error("Azure identity did not return a PostgreSQL access token");
  }
  tokenCache = { token: result.token, expiresOn: result.expiresOnTimestamp, scope };
  return result.token;
}
function buildPoolConfig(overrides = {}, env = process.env) {
  const connectionString = overrides.connectionString ?? resolveDatabaseUrl(env);
  const parsed = parsePostgresUrl(connectionString);
  const authMode = resolveDbAuthMode(env);
  const sslMode = resolvePgSslMode(env, connectionString);
  const user = authMode === "azure-identity" ? env.AZURE_POSTGRES_USER?.trim() || parsed.user : parsed.user;
  if (authMode === "azure-identity" && !user) {
    throw new Error(
      "azure-identity authentication requires a database user (URI user or AZURE_POSTGRES_USER)"
    );
  }
  const password = authMode === "azure-identity" ? () => acquirePostgresAccessToken(parsed.host, env) : parsed.password || void 0;
  const config = {
    host: parsed.host,
    port: parsed.port,
    database: parsed.database,
    user,
    password,
    ssl: buildSslConfig(sslMode, parsed.host, env),
    max: overrides.max,
    connectionTimeoutMillis: overrides.connectionTimeoutMillis,
    idleTimeoutMillis: overrides.idleTimeoutMillis ?? 3e4,
    application_name: "imageflow"
  };
  if (authMode === "azure-identity") {
    config.maxLifetimeSeconds = overrides.maxLifetimeSeconds ?? 45 * 60;
  } else if (overrides.maxLifetimeSeconds != null) {
    config.maxLifetimeSeconds = overrides.maxLifetimeSeconds;
  }
  return config;
}
function createPgPool(overrides = {}, env = process.env) {
  const pool2 = new pg.Pool(buildPoolConfig(overrides, env));
  trackedPools.add(pool2);
  const originalEnd = pool2.end.bind(pool2);
  pool2.end = ((callback) => {
    trackedPools.delete(pool2);
    return callback ? originalEnd(callback) : originalEnd();
  });
  pool2.on("error", (err) => {
    console.error(
      "[pg pool] idle connection error:",
      redactConnectionSecrets(err?.message || String(err))
    );
  });
  return pool2;
}
async function closeAllPools() {
  const pools = Array.from(trackedPools);
  trackedPools.clear();
  await Promise.all(
    pools.map(async (pool2) => {
      try {
        await pool2.end();
      } catch (err) {
        console.error(
          "[pg pool] close failed:",
          redactConnectionSecrets(err instanceof Error ? err.message : String(err))
        );
      }
    })
  );
}
function redactConnectionSecrets(message) {
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]").replace(/(password|pwd)=([^\s&]+)/gi, "$1=[redacted]");
}

// server/schemaBootstrap.ts
var UPLOAD_JOBS_OBJECTS = [
  { kind: "table", name: "imageflow_upload_jobs" },
  { kind: "column", table: "imageflow_upload_jobs", column: "sharepoint_item_id" },
  { kind: "index", name: "imageflow_upload_jobs_status_next_idx" },
  { kind: "index", name: "imageflow_upload_jobs_user_idx" }
];
var UPLOAD_HISTORY_OBJECTS = [
  { kind: "table", name: "imageflow_upload_history" },
  { kind: "index", name: "imageflow_upload_history_uploaded_at_idx" },
  { kind: "index", name: "imageflow_upload_history_user_id_idx" }
];
var CUSTOM_WORK_ORDER_OBJECTS = [
  { kind: "table", name: "imageflow_custom_work_orders" }
];
var PART_OVERRIDE_OBJECTS = [
  { kind: "table", name: "imageflow_part_overrides" }
];
var DRIVE_MIGRATION_OBJECTS = [
  { kind: "table", name: "imageflow_drive_migration_runs" },
  { kind: "table", name: "imageflow_drive_migration_items" },
  { kind: "index", name: "imageflow_drive_migration_items_claim_idx" }
];
var EXCEL_IMPORT_OBJECTS = [
  { kind: "table", name: "imageflow_excel_imports" },
  { kind: "index", name: "imageflow_excel_imports_imported_at_idx" }
];
var REQUIRED_OBJECTS = [
  ...UPLOAD_JOBS_OBJECTS,
  ...UPLOAD_HISTORY_OBJECTS,
  ...CUSTOM_WORK_ORDER_OBJECTS,
  ...PART_OVERRIDE_OBJECTS,
  ...DRIVE_MIGRATION_OBJECTS,
  ...EXCEL_IMPORT_OBJECTS
];
var PG_TRGM_DISABLED_LOG = "[DB] ImageFlow search remains functional. Trigram indexes were not created. Contains and fuzzy searches may be slower.";
var SchemaValidationError = class extends Error {
  constructor(missing) {
    super(`Missing required database objects: ${missing.join(", ")}`);
    this.missing = missing;
    this.name = "SchemaValidationError";
  }
  status = 503;
};
function explicitTrue(value) {
  const raw = (value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}
function explicitFalse(value) {
  const raw = (value ?? "").trim().toLowerCase();
  return raw === "0" || raw === "false" || raw === "no" || raw === "off";
}
function startupDdlEnabled(env = process.env) {
  if (explicitTrue(env.RUN_STARTUP_DDL)) return true;
  if (explicitFalse(env.RUN_STARTUP_DDL)) return false;
  return (env.NODE_ENV || "").trim() !== "production";
}
function pgTrgmEnabled(env = process.env) {
  return explicitTrue(env.ENABLE_PG_TRGM);
}
function formatRequiredObject(obj) {
  if (obj.kind === "table") return `table ${obj.name}`;
  if (obj.kind === "column") return `column ${obj.table}.${obj.column}`;
  return `index ${obj.name}`;
}
async function findMissingObjects(client, objects) {
  const missing = [];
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
        [obj.name]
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
        [obj.table, obj.column]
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
        [obj.name]
      );
      if (!res.rowCount) missing.push(formatRequiredObject(obj));
    }
  }
  return missing;
}
async function assertObjects(client, objects) {
  const missing = await findMissingObjects(client, objects);
  if (missing.length) throw new SchemaValidationError(missing);
}
function logSchemaMode(env = process.env, log2 = console.log) {
  if (startupDdlEnabled(env)) {
    log2("[DB] RUN_STARTUP_DDL is enabled. Schema changes run on first use of each ImageFlow table.");
  } else {
    log2(
      "[DB] RUN_STARTUP_DDL is not enabled. Startup validates required objects and does not change schema. Apply schema with npm run db:deploy."
    );
  }
  if (!pgTrgmEnabled(env)) {
    log2(PG_TRGM_DISABLED_LOG);
    return;
  }
  if (!startupDdlEnabled(env)) {
    log2("[DB] ENABLE_PG_TRGM=true. Process startup will not create pg_trgm. npm run db:deploy applies it.");
    return;
  }
  log2(
    "[DB] ENABLE_PG_TRGM=true. pg_trgm is applied by npm run db:deploy. This application defines no trigram indexes."
  );
}

// server/excelParser.ts
import { readSheet } from "read-excel-file/node";
import { readdirSync } from "fs";
import { fileURLToPath as fileURLToPath2 } from "url";
import { dirname as dirname2, join as join2 } from "path";

// server/driveMigrationPlan.ts
var OLD_PHOTOS_FOLDER = "Old Photos";
var DEPARTMENTS = ["QC", "Testing", "Production"];
var DEPT_ALIASES = {
  qc: "QC",
  quality: "QC",
  qualitycontrol: "QC",
  testing: "Testing",
  test: "Testing",
  production: "Production",
  prod: "Production"
};
var ENTITY_RE = /&(amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/gi;
var ENTITY_MAP = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
function decodeEntities(value) {
  let out = value;
  for (let i = 0; i < 2; i++) {
    out = out.replace(ENTITY_RE, (_m, code) => {
      const lower = code.toLowerCase();
      if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
      if (lower.startsWith("#")) return String.fromCodePoint(Number(lower.slice(1)));
      return ENTITY_MAP[lower] ?? _m;
    });
  }
  return out;
}
function hasEntities(value) {
  return new RegExp(ENTITY_RE.source, "i").test(value);
}
function nameKey(value) {
  return decodeEntities(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}
function canonicalDept(folderName) {
  return DEPT_ALIASES[nameKey(folderName)] ?? null;
}
function cleanSegment(value) {
  return sanitizePathSegment(decodeEntities(value));
}
var JUNK_RE = /^(desktop\.ini|thumbs\.db|\.ds_store|~\$.*)$/i;
var PHOTO_EXT_RE = /\.(jpe?g|jfif|png|gif|bmp|tiff?|heic|heif|webp|dng|cr2|nef|arw)$/i;
function classifyDriveFile(name, mimeType) {
  if (JUNK_RE.test(name)) return { copy: false, reason: "System file (not a photo)" };
  if (mimeType.startsWith("application/vnd.google-apps.")) return { copy: false, reason: "Google Docs item (not a photo)" };
  if (mimeType.startsWith("image/") || PHOTO_EXT_RE.test(name)) return { copy: true };
  return { copy: false, reason: `Not a photo (${mimeType || "unknown type"})` };
}
var NOTE_AFTER_EXT_RE = /^(.*?)\.(jpe?g|jfif|png|gif|bmp|tiff?|heic|heif|webp)\s+(.+)$/i;
var EXT_BY_MIME = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/tiff": "tif",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/webp": "webp"
};
function normalizePhotoName(name, mimeType) {
  if (PHOTO_EXT_RE.test(name)) return name;
  const note = name.match(NOTE_AFTER_EXT_RE);
  if (note) return `${note[1]} ${note[3].trim()}.${note[2]}`;
  const ext = EXT_BY_MIME[mimeType.toLowerCase()];
  return ext ? `${name}.${ext}` : name;
}
function mapDrivePath(folders) {
  if (folders.length >= 3) {
    const dept = canonicalDept(folders[1]);
    if (dept) {
      return {
        kind: "mapped",
        dept,
        driveCustomer: folders[0],
        workOrder: cleanSegment(folders[2]),
        subfolders: folders.slice(3).map(cleanSegment)
      };
    }
  }
  return { kind: "old_photos", folder: [OLD_PHOTOS_FOLDER, ...folders.map(cleanSegment)].join("/") };
}
function resolveCustomerFolder(driveCustomer, existingInDept) {
  const key = nameKey(driveCustomer);
  const decoded = cleanSegment(driveCustomer);
  const matches = existingInDept.filter((n) => nameKey(n) === key);
  if (matches.length === 0) return { name: decoded, existing: false };
  const exact = matches.find((n) => n === decoded);
  if (exact) return { name: exact, existing: true };
  const clean = matches.find((n) => !hasEntities(n));
  if (clean) return { name: clean, existing: true };
  return { name: cleanSegment(matches[0]), existing: true };
}
function planRenames(existingByDept) {
  const renames = [];
  const conflicts = [];
  for (const dept of DEPARTMENTS) {
    const names = existingByDept[dept] ?? [];
    for (const from of names) {
      if (!hasEntities(from)) continue;
      const to = cleanSegment(from);
      if (to === from) continue;
      (names.includes(to) ? conflicts : renames).push({ dept, from, to });
    }
  }
  return { renames, conflicts };
}
function uniqueFileName(folder, fileName, taken) {
  const clean = sanitizePathSegment(fileName);
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : "";
  let candidate = clean;
  for (let n = 2; taken.has(`${folder}/${candidate}`.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
  taken.add(`${folder}/${candidate}`.toLowerCase());
  return candidate;
}

// server/excelParser.ts
var __filename = fileURLToPath2(import.meta.url);
var __dirname = dirname2(__filename);
var cachedData = null;
var currentFileName = null;
async function parseExcelFile(input) {
  const rows = await readSheet(input);
  const workOrderData = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const workOrder = row[4] != null ? String(row[4]).trim() : "";
    const customerName = row[6] != null ? decodeEntities(String(row[6])).trim() : "";
    const rev = row[14] != null ? String(row[14]).trim() : "";
    const partNumber = row[9] != null ? String(row[9]).trim() : "";
    if (workOrder && partNumber) {
      workOrderData.push({
        workOrder,
        partNumber,
        customerName: customerName || "",
        rev: rev || ""
      });
    }
  }
  return workOrderData;
}
function getLatestExcelFile() {
  try {
    const assetsPath = join2(__dirname, "..", "attached_assets");
    const files = readdirSync(assetsPath);
    const excelFiles = files.filter(
      (file) => (file.startsWith("OpenOrdersAllQtyOnly_") || file === "OpenOrdersAllQtyOnly_seed.xlsx") && file.endsWith(".xlsx")
    );
    if (excelFiles.length === 0) {
      return null;
    }
    const ranked = [...excelFiles].sort((a, b) => {
      if (a.includes("seed") && !b.includes("seed")) return 1;
      if (b.includes("seed") && !a.includes("seed")) return -1;
      const timestampA = parseInt(a.match(/\d{10,}/)?.[0] || a.match(/\d+/)?.[0] || "0", 10);
      const timestampB = parseInt(b.match(/\d{10,}/)?.[0] || b.match(/\d+/)?.[0] || "0", 10);
      return timestampB - timestampA;
    });
    return ranked[0];
  } catch (error) {
    const code = error?.code || "";
    const msg = error?.message || String(error);
    if (code === "ENOENT" || msg.includes("ENOENT") || msg.includes("no such file")) {
      console.warn("[excelParser] attached_assets missing or unreadable \u2014 Excel work-order data unavailable until a file is mounted.");
    } else {
      console.warn("[excelParser] Could not find latest Excel file:", msg);
    }
    return null;
  }
}
async function reloadExcelData() {
  try {
    const latestFile = getLatestExcelFile();
    if (!latestFile) {
      return { success: false, error: "No Excel file found" };
    }
    const excelPath = join2(__dirname, "..", "attached_assets", latestFile);
    cachedData = await parseExcelFile(excelPath);
    currentFileName = latestFile;
    return { success: true, fileName: latestFile };
  } catch (error) {
    console.error("Error reloading Excel data:", error);
    return { success: false, error: error.message || String(error) };
  }
}
async function loadExcelFromBuffer(buffer, fileName) {
  try {
    const data = await parseExcelFile(buffer);
    cachedData = data;
    currentFileName = fileName;
    return { success: true, fileName, rowsProcessed: data.length };
  } catch (error) {
    console.error("Error loading uploaded Excel data:", error);
    return { success: false, error: error.message || String(error) };
  }
}
function getWorkOrderData() {
  return cachedData || [];
}
function getCurrentFileName() {
  return currentFileName;
}
function getPartNumbersByWorkOrder(workOrder) {
  const data = getWorkOrderData();
  return data.filter((item) => item.workOrder === workOrder).map((item) => ({
    partNumber: item.partNumber,
    rev: item.rev,
    customerName: item.customerName
  }));
}
function getAllWorkOrders() {
  const data = getWorkOrderData();
  const uniqueWorkOrders = Array.from(new Set(data.map((item) => item.workOrder)));
  return uniqueWorkOrders.sort();
}
(async () => {
  try {
    const latestFile = getLatestExcelFile();
    if (!latestFile) {
      console.warn(
        "[excelParser] No OpenOrders Excel file in attached_assets \u2014 work-order lookup empty until a file is mounted or SFTP sync runs."
      );
      return;
    }
    const excelPath = join2(__dirname, "..", "attached_assets", latestFile);
    cachedData = await parseExcelFile(excelPath);
    currentFileName = latestFile;
    console.log(`[excelParser] Loaded initial Excel file: ${latestFile}`);
  } catch (error) {
    const code = error?.code || "";
    const msg = error?.message || String(error);
    if (code === "ENOENT" || msg.includes("ENOENT") || msg.includes("no such file")) {
      console.warn("[excelParser] Initial Excel file missing \u2014 skipping load (SharePoint image uploads unaffected).");
    } else {
      console.warn("[excelParser] Skipping initial Excel load:", msg);
    }
  }
})();

// server/aceSso.ts
import { createHmac, timingSafeEqual } from "crypto";

// server/azureAppServiceAuth.ts
var OBJECT_ID_TYPES = [
  "http://schemas.microsoft.com/identity/claims/objectidentifier",
  "oid"
];
var EMAIL_TYPES = [
  "preferred_username",
  "email",
  "upn",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn"
];
var NAME_TYPES = [
  "name",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"
];
var GROUP_TYPES = [
  "groups",
  "http://schemas.microsoft.com/ws/2008/06/identity/claims/groups"
];
var ROLE_TYPES = [
  "roles",
  "role",
  "http://schemas.microsoft.com/ws/2008/06/identity/claims/role"
];
var PREFERRED_USERNAME_TYPES = ["preferred_username"];
function resolveAuthMode(env = process.env) {
  const raw = (env.AUTH_MODE ?? "legacy").trim().toLowerCase();
  if (raw === "" || raw === "legacy" || raw === "portainer") return "legacy";
  if (raw === "azure-app-service" || raw === "azure") return "azure-app-service";
  throw new Error('AUTH_MODE must be "legacy" or "azure-app-service"');
}
var GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var GROUP_OBJECT_ID_PATTERN = GUID_PATTERN;
var BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
function configuredGroupIds(env = process.env) {
  const raw = [env.AZURE_AUTH_GROUP_IDS, env.AZURE_AUTH_GROUP_ID].filter(Boolean).join(",");
  const ids = raw.split(/[,\s]+/).map((part) => part.trim()).filter(Boolean).filter((part) => GROUP_OBJECT_ID_PATTERN.test(part));
  return Array.from(new Set(ids));
}
function readPrincipalHeader(headers) {
  if (!headers) return void 0;
  const raw = headers["x-ms-client-principal"];
  if (Array.isArray(raw)) return raw[0];
  return raw;
}
function isAnonymousHealthPath(path3) {
  return path3 === "/health/live" || path3 === "/health/ready";
}
function decodePrincipalJson(header) {
  const trimmed = header.trim();
  if (!trimmed || trimmed.length > 1e5 || !BASE64_PATTERN.test(trimmed)) return null;
  let json;
  try {
    json = Buffer.from(trimmed, "base64").toString("utf8");
  } catch {
    return null;
  }
  if (!json.trim().startsWith("{")) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
function claimList(payload) {
  if (!payload || typeof payload !== "object") return [];
  const claims = payload.claims;
  if (!Array.isArray(claims)) return [];
  return claims.filter((claim) => {
    return !!claim && typeof claim === "object" && typeof claim.typ === "string";
  });
}
function firstClaim(claims, types) {
  const wanted = new Set(types.map((type) => type.toLowerCase()));
  for (const claim of claims) {
    if (!wanted.has(claim.typ.toLowerCase())) continue;
    if (typeof claim.val === "string" && claim.val.trim()) return claim.val.trim();
  }
  return null;
}
function multiValueClaims(claims, types, splitValues = true) {
  const wanted = new Set(types.map((type) => type.toLowerCase()));
  const valuesOut = [];
  for (const claim of claims) {
    if (!wanted.has(claim.typ.toLowerCase())) continue;
    const values = Array.isArray(claim.val) ? claim.val : [claim.val];
    for (const value of values) {
      if (typeof value !== "string") continue;
      if (!splitValues) {
        if (value.trim()) valuesOut.push(value.trim());
        continue;
      }
      for (const part of value.split(/[,\s]+/)) {
        if (part.trim()) valuesOut.push(part.trim());
      }
    }
  }
  return Array.from(new Set(valuesOut));
}
function groupClaims(claims) {
  return multiValueClaims(claims, GROUP_TYPES);
}
function roleClaims(claims) {
  return multiValueClaims(claims, ROLE_TYPES, false);
}
function principalFromPayload(payload) {
  const claims = claimList(payload);
  const objectId = firstClaim(claims, OBJECT_ID_TYPES);
  if (!objectId || !GUID_PATTERN.test(objectId)) return null;
  const authType = payload && typeof payload === "object" && typeof payload.auth_typ === "string" ? payload.auth_typ : null;
  const email = firstClaim(claims, EMAIL_TYPES);
  const name = firstClaim(claims, NAME_TYPES);
  return {
    objectId,
    userId: objectId,
    email,
    preferredUsername: firstClaim(claims, PREFERRED_USERNAME_TYPES),
    name,
    displayName: name,
    provider: authType,
    roles: roleClaims(claims),
    groups: groupClaims(claims),
    authType
  };
}
function authorizeAzurePrincipal(header, env = process.env) {
  if (!header?.trim()) return { ok: false, status: 401, error: "malformed_principal" };
  const payload = decodePrincipalJson(header);
  const principal = payload ? principalFromPayload(payload) : null;
  if (!principal) return { ok: false, status: 401, error: "malformed_principal" };
  const allowed = configuredGroupIds(env);
  if (allowed.length === 0) return { ok: false, status: 403, error: "group_not_configured" };
  if (!principal.groups.some((group) => allowed.includes(group))) {
    return { ok: false, status: 403, error: "group_not_authorized" };
  }
  return { ok: true, principal };
}

// server/aceSso.ts
var SSO_COOKIE = "ace_sso";
var SSO_JWT_EXPIRY_SECONDS = 8 * 60 * 60;
var SSO_REFRESH_THRESHOLD_SECONDS = 2 * 60 * 60;
function base64urlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function base64urlDecode(input) {
  const pad = (4 - input.length % 4) % 4;
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  return Buffer.from(b64, "base64");
}
function signHs256Jwt(payload, secret, expiresInSeconds) {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1e3);
  const body = { ...payload, iat: now, exp: now + expiresInSeconds };
  const h = base64urlEncode(JSON.stringify(header));
  const p = base64urlEncode(JSON.stringify(body));
  const data = `${h}.${p}`;
  const sig = createHmac("sha256", secret).update(data).digest();
  return `${data}.${base64urlEncode(sig)}`;
}
function verifyHs256Jwt(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const data = `${h}.${p}`;
  const expected = createHmac("sha256", secret).update(data).digest();
  let actual;
  try {
    actual = base64urlDecode(s);
  } catch {
    return null;
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64urlDecode(p).toString("utf8"));
    if (typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1e3)) {
      return null;
    }
    if (!payload.sub || !payload.email) return null;
    return payload;
  } catch {
    return null;
  }
}
function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}
function cookieDomainOptions() {
  const domain = process.env.APP_DOMAIN;
  const isLocal = !domain || domain === "localhost" || domain === "127.0.0.1";
  return isLocal ? {} : { domain: `.${domain}` };
}
function useSecureCookies() {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  return process.env.NODE_ENV === "production";
}
function setAceSsoCookie(res, token) {
  res.cookie(SSO_COOKIE, token, {
    httpOnly: true,
    secure: useSecureCookies(),
    sameSite: "lax",
    path: "/",
    // Persist across browser reloads for the JWT lifetime (session cookies can
    // be dropped by some browsers / IT policies and look like a logout).
    maxAge: SSO_JWT_EXPIRY_SECONDS * 1e3,
    ...cookieDomainOptions()
  });
}
function clearAceSsoCookie(res) {
  res.cookie(SSO_COOKIE, "", {
    httpOnly: true,
    secure: useSecureCookies(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    ...cookieDomainOptions()
  });
}
function verifyAceSsoToken(token) {
  const secret = process.env.SSO_JWT_SECRET;
  if (!secret || !token) return null;
  return verifyHs256Jwt(token, secret);
}
function hasAppAccess(payload, app2) {
  if (!payload) return false;
  return payload.apps?.includes(app2) ?? false;
}
function isImageflowAdminUser(user) {
  if (!user) return false;
  if (user.id === "local-dev" || user.sub === "local-dev") return true;
  const emails = (process.env.IMAGEFLOW_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (user.email && emails.includes(user.email.toLowerCase())) return true;
  const groupIds = (process.env.IMAGEFLOW_ADMIN_GROUP_IDS || "").split(/[,\s]+/).map((e) => e.trim()).filter(Boolean);
  if (groupIds.length && (user.groups || []).some((g) => groupIds.includes(g))) {
    return true;
  }
  return [...user.groups || [], ...user.roles || []].some((g) => /admin/i.test(g));
}
function refreshSsoTokenIfNeeded(token, payload, res) {
  try {
    const secret = process.env.SSO_JWT_SECRET;
    if (!secret) return;
    if (typeof payload.exp === "number" && payload.exp - Math.floor(Date.now() / 1e3) >= SSO_REFRESH_THRESHOLD_SECONDS) {
      return;
    }
    const newToken = signHs256Jwt(
      {
        sub: payload.sub,
        email: payload.email,
        name: payload.name,
        employeeId: payload.employeeId,
        groups: payload.groups,
        apps: payload.apps
      },
      secret,
      SSO_JWT_EXPIRY_SECONDS
    );
    setAceSsoCookie(res, newToken);
  } catch {
  }
}
function buildSsoLoginUrl(req, nextPath = "/") {
  const ssoBase = process.env.SSO_LOGIN_URL;
  if (!ssoBase) return null;
  const appUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
  const callback = `${appUrl}/api/auth/sso/callback`;
  const withNext = nextPath && nextPath !== "/" ? `${callback}?next=${encodeURIComponent(nextPath)}` : callback;
  return `${ssoBase}?redirect_uri=${encodeURIComponent(withNext)}`;
}
function tryAceSsoFromRequest(req, res) {
  const cookies = parseCookies(req);
  const token = cookies[SSO_COOKIE];
  if (!token) return null;
  const payload = verifyAceSsoToken(token);
  if (!payload) return null;
  req.aceSsoUser = { ...payload, id: payload.sub };
  refreshSsoTokenIfNeeded(token, payload, res);
  return payload;
}
function syntheticLocalUserAllowed(env = process.env) {
  if ((env.NODE_ENV || "").trim().toLowerCase() === "production") return false;
  const raw = env.ENABLE_LOCAL_DEV_USER?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}
function applyAzurePrincipal(req, principal, app2) {
  req.aceSsoUser = {
    id: principal.objectId,
    sub: principal.objectId,
    email: principal.email || "",
    name: principal.name || "",
    groups: principal.groups,
    roles: principal.roles,
    apps: [app2]
  };
}
function requireAceSsoApp(app2) {
  return (req, res, next) => {
    let mode;
    try {
      mode = resolveAuthMode();
    } catch {
      res.status(500).json({ error: "Invalid AUTH_MODE" });
      return;
    }
    if (mode === "azure-app-service") {
      const result = authorizeAzurePrincipal(readPrincipalHeader(req.headers));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      applyAzurePrincipal(req, result.principal, app2);
      next();
      return;
    }
    if (!isSsoEnabled()) {
      if (!syntheticLocalUserAllowed()) {
        res.status(500).json({ error: "sso_not_configured" });
        return;
      }
      req.aceSsoUser = {
        id: "local-dev",
        sub: "local-dev",
        email: "local@aceelectronics.com",
        name: "Local User",
        apps: [app2]
      };
      return next();
    }
    const payload = tryAceSsoFromRequest(req, res);
    if (!payload) {
      const loginUrl = buildSsoLoginUrl(req);
      if (loginUrl) {
        res.status(401).json({
          error: "Unauthorized",
          ssoLoginUrl: loginUrl
        });
        return;
      }
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!hasAppAccess(payload, app2)) {
      res.status(403).json({
        error: "Forbidden",
        message: "You do not have access to this application."
      });
      return;
    }
    next();
  };
}
var STATIC_ASSET_PREFIXES = [
  "/assets/",
  "/src/",
  // Vite dev
  "/@vite/",
  "/@fs/",
  "/@id/",
  "/@react-refresh",
  "/node_modules/"
];
var STATIC_ASSET_EXTENSIONS = /\.(js|mjs|cjs|css|map|ico|png|jpe?g|gif|svg|webp|woff2?|ttf|eot|txt|webmanifest)$/i;
function isPublicStaticPath(pathname) {
  if (STATIC_ASSET_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (STATIC_ASSET_EXTENSIONS.test(pathname)) return true;
  return false;
}
function requireAceSsoSpa(app2) {
  return (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    let mode = "legacy";
    try {
      mode = resolveAuthMode();
    } catch {
      res.status(500).send("Invalid AUTH_MODE");
      return;
    }
    if (mode === "azure-app-service") {
      if (isAnonymousHealthPath(req.path)) return next();
      const result = authorizeAzurePrincipal(readPrincipalHeader(req.headers));
      if (!result.ok) {
        res.status(result.status).send(result.error);
        return;
      }
      applyAzurePrincipal(req, result.principal, app2);
      return next();
    }
    if (req.path === "/health" || req.path.startsWith("/health/")) return next();
    if (isPublicStaticPath(req.path)) return next();
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (!isSsoEnabled()) {
      if (!syntheticLocalUserAllowed()) {
        res.status(500).send("SSO is not configured");
        return;
      }
      return next();
    }
    const payload = tryAceSsoFromRequest(req, res);
    if (payload && hasAppAccess(payload, app2)) {
      return next();
    }
    const loginUrl = buildSsoLoginUrl(req, req.path || "/");
    if (loginUrl) {
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, private"
      );
      res.setHeader("Pragma", "no-cache");
      return res.redirect(302, loginUrl);
    }
    return next();
  };
}
function safeSpaNextPath(nextPath) {
  if (!nextPath || !nextPath.startsWith("/") || nextPath.startsWith("//")) return "/";
  if (isPublicStaticPath(nextPath)) return "/";
  return nextPath;
}
function registerAceSsoRoutes(app2, appSlug = "imageflow") {
  app2.get("/api/auth/sso/callback", (req, res) => {
    try {
      if (resolveAuthMode() === "azure-app-service") {
        const result = authorizeAzurePrincipal(readPrincipalHeader(req.headers));
        if (!result.ok) return res.status(result.status).json({ error: result.error });
      }
    } catch {
      return res.status(500).json({ error: "Invalid AUTH_MODE" });
    }
    const rawToken = req.query.ace_token;
    const safeNext = safeSpaNextPath(req.query.next);
    if (!rawToken) return res.redirect(safeNext);
    const token = decodeURIComponent(rawToken);
    const payload = verifyAceSsoToken(token);
    if (!payload) return res.redirect("/");
    if (!hasAppAccess(payload, appSlug)) {
      clearAceSsoCookie(res);
      return res.status(403).send("You do not have access to ImageFlow. Contact your administrator.");
    }
    setAceSsoCookie(res, token);
    res.redirect(safeNext);
  });
  app2.get("/api/auth/sso/session", (req, res) => {
    let mode = "legacy";
    try {
      mode = resolveAuthMode();
    } catch {
      res.status(500).json({ error: "Invalid AUTH_MODE" });
      return;
    }
    if (mode === "azure-app-service") {
      const result = authorizeAzurePrincipal(readPrincipalHeader(req.headers));
      if (!result.ok) {
        res.status(result.status).json({ authenticated: false, error: result.error });
        return;
      }
      applyAzurePrincipal(req, result.principal, appSlug);
      res.json({
        authenticated: true,
        via: "azure-app-service",
        ssoEnabled: false,
        user: {
          id: result.principal.objectId,
          email: result.principal.email,
          name: result.principal.name,
          groups: result.principal.groups,
          roles: result.principal.roles,
          apps: [appSlug],
          isAdmin: isImageflowAdminUser(req.aceSsoUser)
        }
      });
      return;
    }
    if (!isSsoEnabled()) {
      if (!syntheticLocalUserAllowed()) {
        return res.status(500).json({ authenticated: false, error: "sso_not_configured" });
      }
      return res.json({
        authenticated: true,
        via: "disabled",
        ssoEnabled: false,
        user: {
          id: "local-dev",
          email: "local@aceelectronics.com",
          name: "Local User",
          groups: [],
          apps: [appSlug],
          isAdmin: true
        }
      });
    }
    const payload = tryAceSsoFromRequest(req, res);
    if (payload && hasAppAccess(payload, appSlug)) {
      return res.json({
        authenticated: true,
        via: "sso",
        ssoEnabled: true,
        user: {
          id: payload.sub,
          email: payload.email,
          name: payload.name,
          groups: payload.groups ?? [],
          apps: payload.apps ?? [],
          isAdmin: isImageflowAdminUser(payload)
        }
      });
    }
    const loginUrl = buildSsoLoginUrl(req, "/");
    if (loginUrl) {
      return res.json({
        authenticated: false,
        ssoEnabled: true,
        ssoLoginUrl: loginUrl
      });
    }
    res.json({ authenticated: false, ssoEnabled: true });
  });
  const azureLogoutAllowed = (req, res) => {
    try {
      if (resolveAuthMode() !== "azure-app-service") return true;
    } catch {
      res.status(500).json({ error: "Invalid AUTH_MODE" });
      return false;
    }
    const result = authorizeAzurePrincipal(readPrincipalHeader(req.headers));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return false;
    }
    return true;
  };
  app2.post("/api/auth/sso/logout", (req, res) => {
    if (!azureLogoutAllowed(req, res)) return;
    clearAceSsoCookie(res);
    res.json({ ok: true });
  });
  app2.get("/api/auth/sso/logout", (req, res) => {
    if (!azureLogoutAllowed(req, res)) return;
    clearAceSsoCookie(res);
    try {
      if (resolveAuthMode() === "azure-app-service") {
        return res.redirect("/.auth/logout?post_logout_redirect_uri=/");
      }
    } catch {
    }
    const ssoBase = process.env.SSO_LOGIN_URL;
    if (ssoBase) return res.redirect(ssoBase);
    res.redirect("/");
  });
}

// server/db.ts
import { drizzle } from "drizzle-orm/node-postgres";

// shared/schema.ts
var schema_exports = {};
__export(schema_exports, {
  UPLOAD_JOB_STATUSES: () => UPLOAD_JOB_STATUSES,
  excelImports: () => excelImports,
  insertUserSchema: () => insertUserSchema,
  uploadHistory: () => uploadHistory,
  uploadJobs: () => uploadJobs,
  users: () => users
});
import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  varchar
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
var users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull()
});
var insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true
});
var uploadHistory = pgTable("imageflow_upload_history", {
  id: text("id").primaryKey(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  workOrderNumber: text("work_order_number").notNull(),
  partNumber: text("part_number").notNull().default(""),
  rev: text("rev").notNull().default(""),
  customerName: text("customer_name").notNull(),
  folderPath: text("folder_path").notNull(),
  fileName: text("file_name"),
  webUrl: text("web_url"),
  dept: text("dept"),
  userId: text("user_id").notNull(),
  userEmail: text("user_email").notNull(),
  userName: text("user_name").notNull()
});
var bytea = customType({
  dataType() {
    return "bytea";
  }
});
var UPLOAD_JOB_STATUSES = [
  "staged",
  "uploading",
  "checkin_pending",
  "blocked",
  "done",
  "failed"
];
var uploadJobs = pgTable(
  "imageflow_upload_jobs",
  {
    id: text("id").primaryKey(),
    status: text("status").$type().notNull().default("staged"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastError: text("last_error"),
    bytes: bytea("bytes"),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    fileName: text("file_name").notNull(),
    dept: text("dept").notNull(),
    customerName: text("customer_name").notNull(),
    workOrderNumber: text("work_order_number").notNull(),
    partNumber: text("part_number").notNull().default(""),
    rev: text("rev").notNull().default(""),
    userId: text("user_id").notNull(),
    userEmail: text("user_email").notNull(),
    userName: text("user_name").notNull(),
    sharepointPath: text("sharepoint_path"),
    sharepointItemId: text("sharepoint_item_id"),
    webUrl: text("web_url"),
    clientInfo: jsonb("client_info"),
    receivedMs: integer("received_ms"),
    graphMs: integer("graph_ms"),
    graphTimings: jsonb("graph_timings"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true })
  },
  (t) => [
    index("imageflow_upload_jobs_status_next_idx").on(t.status, t.nextAttemptAt),
    index("imageflow_upload_jobs_user_idx").on(t.userId)
  ]
);
var excelImports = pgTable(
  "imageflow_excel_imports",
  {
    id: text("id").primaryKey(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    rowsProcessed: integer("rows_processed").notNull().default(0),
    success: boolean("success").notNull().default(false),
    error: text("error"),
    userId: text("user_id").notNull(),
    userEmail: text("user_email").notNull(),
    userName: text("user_name").notNull()
  },
  (t) => [index("imageflow_excel_imports_imported_at_idx").on(t.importedAt)]
);

// server/db.ts
var pool = null;
var db = null;
var ensurePromise = null;
function isDatabaseConfigured() {
  return resolveDatabaseUrlSource() !== null;
}
function getDb() {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not set \u2014 upload history requires Postgres");
  }
  if (!pool) {
    pool = createPgPool({ max: 8 });
    db = drizzle(pool, { schema: schema_exports });
  }
  return db;
}
function getPool() {
  getDb();
  return pool;
}
var ensureJobsPromise = null;
async function ensureUploadJobsTable() {
  if (!isDatabaseConfigured()) return;
  if (!ensureJobsPromise) {
    ensureJobsPromise = (async () => {
      const client = await getPool().connect();
      try {
        if (!startupDdlEnabled()) {
          await assertObjects(client, UPLOAD_JOBS_OBJECTS);
          return;
        }
        await client.query("SELECT pg_advisory_lock($1)", [874203152]);
        try {
          if (!await tableExists(client, "imageflow_upload_jobs")) {
            await client.query(`
              CREATE TABLE imageflow_upload_jobs (
                id text PRIMARY KEY,
                status text NOT NULL DEFAULT 'staged',
                attempts integer NOT NULL DEFAULT 0,
                next_attempt_at timestamptz NOT NULL DEFAULT now(),
                locked_until timestamptz,
                last_error text,
                bytes bytea,
                content_type text NOT NULL,
                size_bytes integer NOT NULL,
                sha256 text NOT NULL,
                file_name text NOT NULL,
                dept text NOT NULL,
                customer_name text NOT NULL,
                work_order_number text NOT NULL,
                part_number text NOT NULL DEFAULT '',
                rev text NOT NULL DEFAULT '',
                user_id text NOT NULL,
                user_email text NOT NULL,
                user_name text NOT NULL,
                sharepoint_path text,
                web_url text,
                client_info jsonb,
                received_ms integer,
                graph_ms integer,
                graph_timings jsonb,
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now(),
                completed_at timestamptz
              )
            `);
          }
          await client.query(`
            ALTER TABLE imageflow_upload_jobs ADD COLUMN IF NOT EXISTS sharepoint_item_id text;
            CREATE INDEX IF NOT EXISTS imageflow_upload_jobs_status_next_idx
              ON imageflow_upload_jobs (status, next_attempt_at);
            CREATE INDEX IF NOT EXISTS imageflow_upload_jobs_user_idx
              ON imageflow_upload_jobs (user_id);
          `);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [874203152]);
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      ensureJobsPromise = null;
      throw err;
    });
  }
  await ensureJobsPromise;
}
async function tableExists(client, tableName) {
  const res = await client.query(
    `SELECT 1
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = $1
      LIMIT 1`,
    [tableName]
  );
  return res.rowCount !== null && res.rowCount > 0;
}
async function ensureUploadHistoryTable() {
  if (!isDatabaseConfigured()) return;
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const client = await getPool().connect();
      try {
        if (!startupDdlEnabled()) {
          await assertObjects(client, UPLOAD_HISTORY_OBJECTS);
          return;
        }
        await client.query("SELECT pg_advisory_lock($1)", [874203151]);
        try {
          if (await tableExists(client, "imageflow_upload_history")) {
            await client.query(`
              CREATE INDEX IF NOT EXISTS imageflow_upload_history_uploaded_at_idx
                ON imageflow_upload_history (uploaded_at DESC);
              CREATE INDEX IF NOT EXISTS imageflow_upload_history_user_id_idx
                ON imageflow_upload_history (user_id);
            `);
            return;
          }
          try {
            await client.query(`
              CREATE TABLE imageflow_upload_history (
                id text PRIMARY KEY,
                uploaded_at timestamptz NOT NULL DEFAULT now(),
                work_order_number text NOT NULL,
                part_number text NOT NULL DEFAULT '',
                rev text NOT NULL DEFAULT '',
                customer_name text NOT NULL,
                folder_path text NOT NULL,
                file_name text,
                web_url text,
                dept text,
                user_id text NOT NULL,
                user_email text NOT NULL,
                user_name text NOT NULL
              )
            `);
          } catch (err) {
            const code = err?.code;
            const msg = String(err?.message || "");
            if (code === "23505" || msg.includes("pg_type_typname_nsp_index") || msg.includes("already exists")) {
              if (await tableExists(client, "imageflow_upload_history")) {
                await client.query(`
                  CREATE INDEX IF NOT EXISTS imageflow_upload_history_uploaded_at_idx
                    ON imageflow_upload_history (uploaded_at DESC);
                  CREATE INDEX IF NOT EXISTS imageflow_upload_history_user_id_idx
                    ON imageflow_upload_history (user_id);
                `);
                return;
              }
            }
            throw err;
          }
          await client.query(`
            CREATE INDEX IF NOT EXISTS imageflow_upload_history_uploaded_at_idx
              ON imageflow_upload_history (uploaded_at DESC);
            CREATE INDEX IF NOT EXISTS imageflow_upload_history_user_id_idx
              ON imageflow_upload_history (user_id);
          `);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [874203151]);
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

// server/excelImports.ts
import { randomUUID as randomUUID2 } from "crypto";
import { desc } from "drizzle-orm";
var ensurePromise2 = null;
async function ensureExcelImportsTable() {
  if (!isDatabaseConfigured()) return;
  if (!ensurePromise2) {
    ensurePromise2 = (async () => {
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
      ensurePromise2 = null;
      throw err;
    });
  }
  await ensurePromise2;
}
function toDto(row) {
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
    userName: row.userName
  };
}
async function recordExcelImport(entry) {
  if (!isDatabaseConfigured()) {
    console.warn("[excelImports] DATABASE_URL not set \u2014 skipping import audit row");
    return null;
  }
  await ensureExcelImportsTable();
  const db2 = getDb();
  const [row] = await db2.insert(excelImports).values({
    id: randomUUID2(),
    fileName: entry.fileName,
    sizeBytes: entry.sizeBytes,
    rowsProcessed: entry.rowsProcessed,
    success: entry.success,
    error: entry.error ?? null,
    userId: entry.userId,
    userEmail: entry.userEmail,
    userName: entry.userName
  }).returning();
  return row ? toDto(row) : null;
}
async function listExcelImports(options = {}) {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not set \u2014 import history requires Postgres");
  }
  await ensureExcelImportsTable();
  const db2 = getDb();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const rows = await db2.select().from(excelImports).orderBy(desc(excelImports.importedAt)).limit(limit);
  return rows.map(toDto);
}

// server/uploadHistory.ts
import { randomUUID as randomUUID3 } from "crypto";
import { desc as desc2, eq } from "drizzle-orm";
function toDto2(row) {
  return {
    id: row.id,
    uploadedAt: row.uploadedAt.toISOString(),
    workOrderNumber: row.workOrderNumber,
    partNumber: row.partNumber,
    rev: row.rev,
    customerName: row.customerName,
    folderPath: row.folderPath,
    fileName: row.fileName ?? null,
    webUrl: row.webUrl ?? null,
    dept: row.dept ?? null,
    userId: row.userId,
    userEmail: row.userEmail,
    userName: row.userName
  };
}
async function recordUploadHistory(entry) {
  if (!isDatabaseConfigured()) {
    console.warn("[uploadHistory] DATABASE_URL not set \u2014 skipping history write");
    return null;
  }
  await ensureUploadHistoryTable();
  const db2 = getDb();
  const [row] = await db2.insert(uploadHistory).values({
    id: randomUUID3(),
    workOrderNumber: entry.workOrderNumber,
    partNumber: entry.partNumber,
    rev: entry.rev,
    customerName: entry.customerName,
    folderPath: entry.folderPath,
    fileName: entry.fileName ?? null,
    webUrl: entry.webUrl ?? null,
    dept: entry.dept ?? null,
    userId: entry.userId,
    userEmail: entry.userEmail,
    userName: entry.userName
  }).returning();
  return row ? toDto2(row) : null;
}
async function listUploadHistory(options) {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not set \u2014 upload history requires Postgres");
  }
  await ensureUploadHistoryTable();
  const db2 = getDb();
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 1e3);
  const rows = options.userId ? await db2.select().from(uploadHistory).where(eq(uploadHistory.userId, options.userId)).orderBy(desc2(uploadHistory.uploadedAt)).limit(limit) : await db2.select().from(uploadHistory).orderBy(desc2(uploadHistory.uploadedAt)).limit(limit);
  return rows.map(toDto2);
}

// server/uploadJobs.ts
import { createHash as createHash2 } from "crypto";
var MAX_JOB_ATTEMPTS = 30;
var JOB_LEASE_SECONDS = 5 * 60;
var CHECKIN_RETRY_SECONDS = 2 * 60;
var DONE_RETENTION_DAYS = 30;
function toStatusDto(row) {
  return {
    id: row.id,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error ?? null,
    nextAttemptAt: row.next_attempt_at ? new Date(row.next_attempt_at).toISOString() : null,
    sharepointPath: row.sharepoint_path ?? null,
    webUrl: row.web_url ?? null,
    updatedAt: new Date(row.updated_at).toISOString()
  };
}
var STATUS_COLUMNS = "id, status, attempts, last_error, next_attempt_at, sharepoint_path, web_url, updated_at, user_id";
async function stageUploadJob(job) {
  await ensureUploadJobsTable();
  const sha256 = createHash2("sha256").update(job.bytes).digest("hex");
  const pool2 = getPool();
  const inserted = await pool2.query(
    `INSERT INTO imageflow_upload_jobs (
       id, status, bytes, content_type, size_bytes, sha256, file_name, dept,
       customer_name, work_order_number, part_number, rev,
       user_id, user_email, user_name, client_info, received_ms
     ) VALUES ($1, 'staged', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${STATUS_COLUMNS}`,
    [
      job.id,
      job.bytes,
      job.contentType,
      job.bytes.length,
      sha256,
      job.fileName,
      job.dept,
      job.customerName,
      job.workOrderNumber,
      job.partNumber,
      job.rev,
      job.userId,
      job.userEmail,
      job.userName,
      job.clientInfo ? JSON.stringify(job.clientInfo) : null,
      job.receivedMs
    ]
  );
  if (inserted.rows[0]) {
    return { created: true, row: toStatusDto(inserted.rows[0]), ownerId: job.userId };
  }
  const existing = await pool2.query(
    `SELECT ${STATUS_COLUMNS} FROM imageflow_upload_jobs WHERE id = $1`,
    [job.id]
  );
  const row = existing.rows[0];
  return { created: false, row: toStatusDto(row), ownerId: row.user_id };
}
async function getUploadJobStatuses(userId, ids) {
  if (ids.length === 0) return [];
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `SELECT ${STATUS_COLUMNS} FROM imageflow_upload_jobs
      WHERE user_id = $1 AND id = ANY($2::text[])`,
    [userId, ids]
  );
  return res.rows.map(toStatusDto);
}
async function retryUploadJob(userId, id) {
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = CASE WHEN status = 'checkin_pending' THEN 'checkin_pending' ELSE 'staged' END,
            attempts = 0, next_attempt_at = now(), locked_until = NULL, updated_at = now()
      WHERE id = $1 AND user_id = $2
        AND status IN ('failed', 'staged', 'blocked', 'checkin_pending')
        AND bytes IS NOT NULL
      RETURNING ${STATUS_COLUMNS}`,
    [id, userId]
  );
  return res.rows[0] ? toStatusDto(res.rows[0]) : null;
}
async function extendUploadJobLease(id) {
  await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET locked_until = now() + ($2 || ' seconds')::interval
      WHERE id = $1 AND status IN ('uploading', 'checkin_pending')`,
    [id, String(JOB_LEASE_SECONDS)]
  );
}
async function claimNextUploadJob() {
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = 'uploading',
            attempts = attempts + 1,
            locked_until = now() + ($1 || ' seconds')::interval,
            updated_at = now()
      WHERE id = (
        SELECT id FROM imageflow_upload_jobs
         WHERE bytes IS NOT NULL
           AND ((status = 'staged' AND next_attempt_at <= now())
             OR (status = 'uploading' AND locked_until < now()))
         ORDER BY created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, attempts, bytes, file_name, dept, customer_name, work_order_number,
                part_number, rev, user_id, user_email, user_name, created_at`,
    [String(JOB_LEASE_SECONDS)]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    attempts: row.attempts,
    bytes: row.bytes,
    fileName: row.file_name,
    dept: row.dept,
    customerName: row.customer_name,
    workOrderNumber: row.work_order_number,
    partNumber: row.part_number,
    rev: row.rev,
    userId: row.user_id,
    userEmail: row.user_email,
    userName: row.user_name,
    createdAt: new Date(row.created_at)
  };
}
async function claimNextCheckinJob() {
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET locked_until = now() + ($1 || ' seconds')::interval, updated_at = now()
      WHERE id = (
        SELECT id FROM imageflow_upload_jobs
         WHERE status = 'checkin_pending'
           AND next_attempt_at <= now()
           AND (locked_until IS NULL OR locked_until < now())
         ORDER BY created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, sharepoint_path, sharepoint_item_id, work_order_number, part_number, rev,
                customer_name, file_name, dept, user_id, user_email, user_name, created_at`,
    [String(JOB_LEASE_SECONDS)]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    sharepointPath: row.sharepoint_path,
    sharepointItemId: row.sharepoint_item_id ?? null,
    workOrderNumber: row.work_order_number,
    partNumber: row.part_number,
    rev: row.rev,
    customerName: row.customer_name,
    fileName: row.file_name,
    dept: row.dept,
    userId: row.user_id,
    userEmail: row.user_email,
    userName: row.user_name,
    createdAt: new Date(row.created_at)
  };
}
async function markUploadJobDone(id, result) {
  await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = 'done', bytes = NULL, locked_until = NULL, last_error = NULL,
            sharepoint_path = $2, sharepoint_item_id = $3, web_url = coalesce($4, web_url),
            graph_ms = coalesce($5, graph_ms), graph_timings = coalesce($6, graph_timings),
            completed_at = now(), updated_at = now()
      WHERE id = $1`,
    [
      id,
      result.sharepointPath,
      result.sharepointItemId,
      result.webUrl,
      result.graphMs ?? null,
      result.graphTimings ? JSON.stringify(result.graphTimings) : null
    ]
  );
}
async function markUploadJobCheckinPending(id, info) {
  await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = 'checkin_pending', locked_until = NULL, last_error = $5,
            sharepoint_path = $2, sharepoint_item_id = $3, web_url = $4,
            next_attempt_at = now() + ($6 || ' seconds')::interval, updated_at = now()
      WHERE id = $1`,
    [id, info.sharepointPath, info.sharepointItemId, info.webUrl, info.error.slice(0, 1e3), String(CHECKIN_RETRY_SECONDS)]
  );
}
async function rescheduleCheckin(id, error) {
  await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET locked_until = NULL, last_error = $2,
            next_attempt_at = now() + ($3 || ' seconds')::interval, updated_at = now()
      WHERE id = $1 AND status = 'checkin_pending'`,
    [id, error.slice(0, 1e3), String(CHECKIN_RETRY_SECONDS)]
  );
}
async function markUploadJobBlocked(id, error) {
  await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = 'blocked', attempts = greatest(attempts - 1, 0), locked_until = NULL,
            last_error = $2, updated_at = now()
      WHERE id = $1`,
    [id, error.slice(0, 1e3)]
  );
}
async function countBlockedJobs() {
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `SELECT count(*)::int AS n FROM imageflow_upload_jobs WHERE status = 'blocked'`
  );
  return res.rows[0]?.n ?? 0;
}
async function releaseBlockedJobs() {
  const res = await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = 'staged', next_attempt_at = now(), updated_at = now()
      WHERE status = 'blocked' AND bytes IS NOT NULL`
  );
  return res.rowCount ?? 0;
}
function backoffSeconds(attempts) {
  const schedule = [15, 30, 60, 120];
  return schedule[attempts - 1] ?? 300;
}
async function markUploadJobFailed(id, attempts, error, options = {}) {
  const permanent = options.permanent === true || attempts >= MAX_JOB_ATTEMPTS;
  await getPool().query(
    `UPDATE imageflow_upload_jobs
        SET status = $2, last_error = $3, locked_until = NULL,
            next_attempt_at = now() + ($4 || ' seconds')::interval,
            updated_at = now()
      WHERE id = $1`,
    [id, permanent ? "failed" : "staged", error.slice(0, 1e3), String(backoffSeconds(attempts))]
  );
  return { permanent };
}
async function purgeOldUploadJobs() {
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `DELETE FROM imageflow_upload_jobs
      WHERE status = 'done' AND completed_at < now() - ($1 || ' days')::interval`,
    [String(DONE_RETENTION_DAYS)]
  );
  return res.rowCount ?? 0;
}
async function getUploadQueueHealth() {
  await ensureUploadJobsTable();
  const res = await getPool().query(
    `SELECT
       count(*) FILTER (WHERE status IN ('staged', 'uploading'))::int AS pending,
       extract(epoch FROM now() - min(created_at) FILTER (WHERE status IN ('staged', 'uploading', 'blocked')))::int AS oldest_pending,
       count(*) FILTER (WHERE status = 'blocked')::int AS blocked,
       count(*) FILTER (WHERE status = 'checkin_pending')::int AS checkin_pending,
       extract(epoch FROM now() - min(created_at) FILTER (WHERE status = 'checkin_pending'))::int AS oldest_checkin,
       count(*) FILTER (WHERE status = 'failed' AND updated_at > now() - interval '24 hours')::int AS failed_24h,
       (SELECT left(last_error, 300) FROM imageflow_upload_jobs WHERE status = 'blocked' ORDER BY updated_at DESC LIMIT 1) AS blocked_error,
       (SELECT left(last_error, 300) FROM imageflow_upload_jobs WHERE status = 'checkin_pending' ORDER BY updated_at DESC LIMIT 1) AS checkin_error
     FROM imageflow_upload_jobs
     WHERE status <> 'done'`
  );
  const r = res.rows[0] ?? {};
  return {
    pending: r.pending ?? 0,
    oldestPendingSec: r.oldest_pending ?? null,
    blocked: r.blocked ?? 0,
    checkinPending: r.checkin_pending ?? 0,
    oldestCheckinPendingSec: r.oldest_checkin ?? null,
    failedLast24h: r.failed_24h ?? 0,
    latestBlockedError: r.blocked_error ?? null,
    latestCheckinError: r.checkin_error ?? null
  };
}
async function listRecentUploadPaths(days = 14) {
  await ensureUploadJobsTable();
  const pool2 = getPool();
  const paths = /* @__PURE__ */ new Set();
  const jobs = await pool2.query(
    `SELECT sharepoint_path FROM imageflow_upload_jobs
      WHERE sharepoint_path IS NOT NULL AND created_at > now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  for (const r of jobs.rows) paths.add(r.sharepoint_path);
  try {
    const hist = await pool2.query(
      `SELECT folder_path, file_name FROM imageflow_upload_history
        WHERE file_name IS NOT NULL AND uploaded_at > now() - ($1 || ' days')::interval`,
      [String(days)]
    );
    for (const r of hist.rows) paths.add(`${r.folder_path}/${r.file_name}`);
  } catch {
  }
  return Array.from(paths);
}
async function getUploadStats(windowDays = 7) {
  await ensureUploadJobsTable();
  const pool2 = getPool();
  const interval = String(windowDays);
  const [current, counts, backlog, timings, devices, errors] = await Promise.all([
    getUploadQueueHealth(),
    pool2.query(
      `SELECT status, count(*)::int AS n FROM imageflow_upload_jobs
        WHERE created_at > now() - ($1 || ' days')::interval GROUP BY status`,
      [interval]
    ),
    pool2.query(
      `SELECT coalesce(sum(size_bytes), 0)::bigint AS b FROM imageflow_upload_jobs
        WHERE bytes IS NOT NULL`
    ),
    pool2.query(
      `SELECT
         percentile_cont(0.5) WITHIN GROUP (ORDER BY received_ms) AS rec_p50,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY received_ms) AS rec_p95,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY graph_ms) AS graph_p50,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY graph_ms) AS graph_p95,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - created_at) * 1000) AS e2e_p50,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - created_at) * 1000) AS e2e_p95
       FROM imageflow_upload_jobs
       WHERE created_at > now() - ($1 || ' days')::interval`,
      [interval]
    ),
    pool2.query(
      `SELECT coalesce(client_info->>'device', 'unknown') AS device,
              count(*)::int AS jobs,
              count(*) FILTER (WHERE status = 'failed')::int AS failed,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY received_ms) AS p95
         FROM imageflow_upload_jobs
        WHERE created_at > now() - ($1 || ' days')::interval
        GROUP BY 1 ORDER BY jobs DESC`,
      [interval]
    ),
    pool2.query(
      `SELECT left(last_error, 160) AS error, count(*)::int AS jobs
         FROM imageflow_upload_jobs
        WHERE created_at > now() - ($1 || ' days')::interval AND last_error IS NOT NULL
        GROUP BY 1 ORDER BY jobs DESC LIMIT 5`,
      [interval]
    )
  ]);
  const num = (v) => v === null || v === void 0 ? null : Math.round(Number(v));
  const t = timings.rows[0] ?? {};
  return {
    windowDays,
    counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
    current,
    backlogBytes: Number(backlog.rows[0]?.b ?? 0),
    receivedMs: { p50: num(t.rec_p50), p95: num(t.rec_p95) },
    graphMs: { p50: num(t.graph_p50), p95: num(t.graph_p95) },
    endToEndMs: { p50: num(t.e2e_p50), p95: num(t.e2e_p95) },
    byDevice: devices.rows.map((r) => ({
      device: r.device,
      jobs: r.jobs,
      failed: r.failed,
      p95ReceivedMs: num(r.p95)
    })),
    topErrors: errors.rows.map((r) => ({ error: r.error, jobs: r.jobs }))
  };
}

// server/uploadWorker.ts
import cron from "node-cron";

// server/jobs.ts
var stops = [];
var stopped = false;
function isSchedulingStopped() {
  return stopped;
}
function trackStop(fn) {
  stops.push(fn);
}
async function stopScheduling() {
  stopped = true;
  const fns = stops.splice(0, stops.length);
  for (const fn of fns) {
    try {
      await fn();
    } catch (err) {
      console.error(
        "[cron] stop failed",
        redactConnectionSecrets(err instanceof Error ? err.message : String(err))
      );
    }
  }
}
async function defaultConnect() {
  return getPool().connect();
}
function failureLine(job, started3, err) {
  const detail = redactConnectionSecrets(err instanceof Error ? err.message : String(err));
  return `[cron] ${job} failure runtimeMs=${Date.now() - started3} ${detail}`;
}
async function runWithAdvisoryLock(job, key, fn, connect = defaultConnect) {
  const started3 = Date.now();
  console.log(`[cron] ${job} start`);
  if (stopped) {
    console.log(`[cron] ${job} lock skipped`);
    return "stopped";
  }
  if (!isDatabaseConfigured()) {
    console.error(failureLine(job, started3, new Error("DATABASE_URL is not set")));
    return "failed";
  }
  let client;
  try {
    client = await connect();
  } catch (err) {
    console.error(failureLine(job, started3, err));
    return "failed";
  }
  let locked = false;
  try {
    const res = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    locked = Boolean(res.rows[0]?.locked);
    if (!locked) {
      console.log(`[cron] ${job} lock skipped`);
      return "skipped";
    }
    console.log(`[cron] ${job} lock acquired`);
    await fn();
    console.log(`[cron] ${job} complete runtimeMs=${Date.now() - started3}`);
    return "ran";
  } catch (err) {
    console.error(failureLine(job, started3, err));
    return "failed";
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [key]);
      } catch (err) {
        console.error(failureLine(job, started3, err));
      }
    }
    client.release();
  }
}
async function acquireJobLock(job, key, connect = defaultConnect) {
  const started3 = Date.now();
  console.log(`[cron] ${job} start`);
  if (stopped) {
    console.log(`[cron] ${job} lock skipped`);
    return null;
  }
  if (!isDatabaseConfigured()) {
    console.error(failureLine(job, started3, new Error("DATABASE_URL is not set")));
    return null;
  }
  let client;
  try {
    client = await connect();
  } catch (err) {
    console.error(failureLine(job, started3, err));
    return null;
  }
  let locked = false;
  try {
    const res = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    locked = Boolean(res.rows[0]?.locked);
  } catch (err) {
    client.release();
    console.error(failureLine(job, started3, err));
    return null;
  }
  if (!locked) {
    client.release();
    console.log(`[cron] ${job} lock skipped`);
    return null;
  }
  console.log(`[cron] ${job} lock acquired`);
  let released = false;
  const release = async (error) => {
    if (released) return;
    released = true;
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [key]);
      if (error) console.error(failureLine(job, started3, error));
      else console.log(`[cron] ${job} complete runtimeMs=${Date.now() - started3}`);
    } catch (err) {
      console.error(failureLine(job, started3, err));
    } finally {
      client.release();
    }
  };
  trackStop(() => release());
  return { release };
}
function trackInterval(timer) {
  trackStop(() => clearInterval(timer));
}
function trackTimeout(timer) {
  trackStop(() => clearTimeout(timer));
}
function trackCron(task) {
  trackStop(() => task.stop());
}

// server/uploadErrors.ts
var BLOCKED_PATTERNS = [
  /Missing required env var/i,
  /Missing Azure credentials/i,
  /looks like a Secret ID/i,
  /AZURE_CLIENT_CERT_PATH not found|Private key not found|Invalid base64 in/i,
  /Azure token request failed \(4\d\d\)/i,
  /SHAREPOINT_SITE_ID is set but not accessible/i,
  /Failed to resolve (SharePoint site|default drive)/i,
  /\((401|403)\)/
];
var PERMANENT_PATTERNS = [
  /SharePoint upload (session )?failed \(400\)/i,
  /Failed to create folder .* \(400\)/i
];
function classifyUploadError(err) {
  if (err instanceof IntegrationDisabledError) return "blocked";
  if (err instanceof SharePointCheckinError) return "checkin";
  const message = err instanceof Error ? err.message : String(err);
  if (BLOCKED_PATTERNS.some((re) => re.test(message))) return "blocked";
  if (PERMANENT_PATTERNS.some((re) => re.test(message))) return "permanent";
  return "transient";
}

// server/uploadWorker.ts
var CONCURRENCY = Math.max(1, Number(process.env.IMAGEFLOW_UPLOAD_CONCURRENCY) || 6);
var CHECKIN_CONCURRENCY = 2;
var POLL_MS = 2e3;
var HEARTBEAT_MS = 6e4;
var PROBE_EVERY_MS = 6e4;
var PURGE_EVERY_MS = 60 * 60 * 1e3;
var NIGHTLY_SWEEP_CRON = "15 2 * * *";
var UPLOAD_WORKER_LOCK = 874203202;
var CHECKIN_SWEEP_LOCK = 874203203;
var started = false;
var active = 0;
var activeCheckins = 0;
var draining = false;
var lastPurgeAt = 0;
var lastProbeAt = 0;
var blocked = null;
var lastSweep = null;
var sweepRunning = false;
function folderOnlyPath(fullPath) {
  const parts = fullPath.split("/").filter(Boolean);
  if (parts.length <= 1) return fullPath;
  return parts.slice(0, -1).join("/");
}
function logUpload(event, fields) {
  console.log(`[upload] ${event} ${JSON.stringify(fields)}`);
}
function withHeartbeat(jobId, fn) {
  const timer = setInterval(() => {
    extendUploadJobLease(jobId).catch(
      (err) => console.warn("[upload] lease heartbeat failed:", err?.message || err)
    );
  }, HEARTBEAT_MS);
  return fn().finally(() => clearInterval(timer));
}
async function recordHistory(job, sharepointPath, webUrl) {
  try {
    await recordUploadHistory({
      workOrderNumber: job.workOrderNumber,
      partNumber: job.partNumber,
      rev: job.rev,
      customerName: job.customerName,
      folderPath: folderOnlyPath(sharepointPath),
      fileName: sharepointPath.split("/").pop() || job.fileName,
      webUrl,
      dept: job.dept,
      userId: job.userId,
      userEmail: job.userEmail,
      userName: job.userName
    });
  } catch (histErr) {
    console.warn("[uploadHistory] failed to record:", histErr?.message || histErr);
  }
}
function enterBlocked(reason) {
  if (!blocked) {
    blocked = { since: Date.now(), reason: reason.slice(0, 500) };
    console.error(`[upload] worker BLOCKED \u2014 pausing uploads until SharePoint access works: ${reason.slice(0, 300)}`);
  }
}
async function processJob(job) {
  const queueWaitMs = Date.now() - job.createdAt.getTime();
  try {
    const result = await withHeartbeat(
      job.id,
      () => uploadFileToSharePoint(job.customerName, job.dept, job.workOrderNumber, job.fileName, job.bytes)
    );
    await markUploadJobDone(job.id, {
      sharepointPath: result.path,
      sharepointItemId: result.itemId,
      webUrl: result.webUrl ?? null,
      graphMs: result.timings.totalMs,
      graphTimings: result.timings
    });
    logUpload("done", { id: job.id, attempt: job.attempts, bytes: job.bytes.length, queueWaitMs, ...result.timings });
    await recordHistory(job, result.path, result.webUrl ?? null);
  } catch (err) {
    const message = err?.message || String(err);
    const kind = classifyUploadError(err);
    if (kind === "checkin" && err instanceof SharePointCheckinError) {
      await markUploadJobCheckinPending(job.id, {
        sharepointPath: err.path,
        sharepointItemId: err.itemId,
        webUrl: err.webUrl ?? null,
        error: message
      });
      logUpload("checkin_pending", { id: job.id, path: err.path, error: message.slice(0, 300) });
      return;
    }
    if (kind === "blocked") {
      await markUploadJobBlocked(job.id, message);
      enterBlocked(message);
      logUpload("blocked", { id: job.id, error: message.slice(0, 300) });
      return;
    }
    const { permanent } = await markUploadJobFailed(job.id, job.attempts, message, {
      permanent: kind === "permanent"
    });
    logUpload(permanent ? "failed" : "retry", {
      id: job.id,
      attempt: job.attempts,
      queueWaitMs,
      error: message.slice(0, 300)
    });
  }
}
async function processCheckinJob(job) {
  try {
    const result = await withHeartbeat(
      job.id,
      () => retryCheckIn(job.sharepointItemId, job.sharepointPath)
    );
    await markUploadJobDone(job.id, {
      sharepointPath: job.sharepointPath,
      sharepointItemId: result.itemId,
      webUrl: result.webUrl ?? null
    });
    logUpload("checkin_repaired", { id: job.id, path: job.sharepointPath });
    await recordHistory(job, job.sharepointPath, result.webUrl ?? null);
  } catch (err) {
    const message = err?.message || String(err);
    await rescheduleCheckin(job.id, message);
    logUpload("checkin_retry", { id: job.id, error: message.slice(0, 300) });
  }
}
async function maybeProbeBlocked() {
  if (Date.now() - lastProbeAt < PROBE_EVERY_MS) return;
  lastProbeAt = Date.now();
  const blockedRows = await countBlockedJobs();
  if (!blocked && blockedRows === 0) return;
  const probe = await probeSharePointAccess();
  if (!probe.ok) {
    enterBlocked(probe.error || "SharePoint probe failed");
    return;
  }
  const released = await releaseBlockedJobs();
  if (blocked || released > 0) {
    logUpload("unblocked", {
      blockedForSec: blocked ? Math.round((Date.now() - blocked.since) / 1e3) : null,
      released
    });
  }
  blocked = null;
}
async function drain() {
  if (draining) return;
  draining = true;
  try {
    await maybeProbeBlocked();
    while (!blocked && active < CONCURRENCY) {
      const job = await claimNextUploadJob();
      if (!job) break;
      active++;
      void processJob(job).finally(() => {
        active--;
        kickUploadWorker();
      });
    }
    while (activeCheckins < CHECKIN_CONCURRENCY) {
      const job = await claimNextCheckinJob();
      if (!job) break;
      activeCheckins++;
      void processCheckinJob(job).finally(() => {
        activeCheckins--;
      });
    }
  } catch (err) {
    console.error("[upload] worker claim failed:", err?.message || err);
  } finally {
    draining = false;
  }
  if (Date.now() - lastPurgeAt > PURGE_EVERY_MS) {
    lastPurgeAt = Date.now();
    purgeOldUploadJobs().then((n) => n > 0 && logUpload("purged", { rows: n })).catch((err) => console.warn("[upload] purge failed:", err?.message || err));
  }
}
async function runCheckinSweep(mode) {
  if (sweepRunning && lastSweep) return lastSweep;
  sweepRunning = true;
  const run = {
    mode,
    startedAt: (/* @__PURE__ */ new Date()).toISOString(),
    finishedAt: null,
    result: null,
    error: null
  };
  lastSweep = run;
  try {
    run.result = mode === "full" ? await sweepTreeCheckedOutByApp() : await sweepPathsCheckedOutByApp(await listRecentUploadPaths(14));
    logUpload("checkin_sweep", { mode, ...run.result, errors: run.result.errors.length });
  } catch (err) {
    run.error = (err?.message || String(err)).slice(0, 500);
    console.error(`[upload] check-in sweep (${mode}) failed:`, run.error);
  } finally {
    run.finishedAt = (/* @__PURE__ */ new Date()).toISOString();
    sweepRunning = false;
  }
  return run;
}
function kickUploadWorker() {
  if (!started) return;
  setImmediate(() => void drain());
}
function startUploadWorker() {
  if (started) return;
  if (!isJobEnabled("IMAGEFLOW_UPLOAD_WORKER")) {
    console.log("[cron] uploadWorker disabled");
    return;
  }
  if (!isDatabaseConfigured()) {
    console.warn("[upload] DATABASE_URL not set \u2014 staging queue disabled; legacy sync upload only");
    return;
  }
  void startUploadWorkerLocked();
}
async function startUploadWorkerLocked() {
  if (started) return;
  const lock = await acquireJobLock("uploadWorker", UPLOAD_WORKER_LOCK);
  if (!lock) return;
  started = true;
  console.log(`[upload] worker started (concurrency=${CONCURRENCY})`);
  const poll = setInterval(() => void drain(), POLL_MS);
  poll.unref();
  trackInterval(poll);
  if (isJobEnabled("ENABLE_UPLOAD_CHECKIN_SWEEP")) {
    const task = cron.schedule(NIGHTLY_SWEEP_CRON, () => {
      void runWithAdvisoryLock("uploadCheckinSweep", CHECKIN_SWEEP_LOCK, async () => {
        await runCheckinSweep("recent");
      });
    }, {
      timezone: "America/New_York"
    });
    trackCron(task);
  } else {
    console.log("[cron] uploadCheckinSweep disabled");
  }
  void drain();
}
function getUploadWorkerStatus() {
  return {
    started,
    active,
    activeCheckins,
    concurrency: CONCURRENCY,
    blocked: blocked ? { since: new Date(blocked.since).toISOString(), reason: blocked.reason } : null,
    lastSweep
  };
}

// server/driveMigration.ts
import { randomUUID as randomUUID4 } from "crypto";

// server/googleDriveReader.ts
import { createSign as createSign2 } from "crypto";
var TOKEN_URL = "https://oauth2.googleapis.com/token";
var DRIVE_API = "https://www.googleapis.com/drive/v3";
var SCOPE = "https://www.googleapis.com/auth/drive.readonly";
var FOLDER_MIME = "application/vnd.google-apps.folder";
var DriveApiError = class extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
    this.name = "DriveApiError";
  }
};
var cachedKey;
var cachedToken = null;
function loadKey() {
  if (cachedKey !== void 0) return cachedKey;
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return cachedKey = null;
  try {
    const text2 = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(text2);
    if (!parsed.client_email || !parsed.private_key) throw new Error("missing client_email/private_key");
    return cachedKey = parsed;
  } catch (err) {
    console.error("[gdrive-reader] GOOGLE_SERVICE_ACCOUNT_JSON is not a valid service-account key:", err.message);
    return cachedKey = null;
  }
}
function googleDriveCredentialsPresent(env = process.env) {
  return Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim());
}
function isGoogleDriveIntegrationEnabled(env = process.env) {
  const flag = env.ENABLE_GOOGLE_DRIVE?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return isIntegrationEnabled("ENABLE_GOOGLE_DRIVE", googleDriveCredentialsPresent(env), env);
}
function getDriveReaderStatus() {
  const key = loadKey();
  return { configured: Boolean(key), serviceAccountEmail: key?.client_email ?? null };
}
function base64Url2(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function getToken() {
  if (!isGoogleDriveIntegrationEnabled()) {
    throw new IntegrationDisabledError(
      "google-drive",
      "Google Drive is disabled. Set GOOGLE_SERVICE_ACCOUNT_JSON and ENABLE_GOOGLE_DRIVE=true outside Replit."
    );
  }
  if (cachedToken && cachedToken.expiresAt - 6e4 > Date.now()) return cachedToken.token;
  const key = loadKey();
  if (!key) throw new Error("Missing required env var: GOOGLE_SERVICE_ACCOUNT_JSON");
  const now = Math.floor(Date.now() / 1e3);
  const header = base64Url2(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url2(
    JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: key.token_uri || TOKEN_URL, iat: now, exp: now + 3600 })
  );
  const signer = createSign2("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const assertion = `${header}.${claims}.${base64Url2(signer.sign(key.private_key))}`;
  const res = await fetch(key.token_uri || TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new DriveApiError(`Google token request failed (${res.status}): ${body.error_description || "no token"}`, res.status);
  }
  cachedToken = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1e3 };
  return cachedToken.token;
}
function sleep2(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
async function driveFetch(url) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${await getToken()}` },
      signal: AbortSignal.timeout(12e4)
    });
    const retryable = res.status === 429 || res.status >= 500 || res.status === 403 && /rateLimitExceeded|userRateLimitExceeded/.test(await res.clone().text());
    if (res.ok || !retryable || attempt >= 4) return res;
    if (res.status === 401) cachedToken = null;
    await res.text().catch(() => "");
    await sleep2(Math.min(3e4, 1e3 * 2 ** attempt));
  }
}
async function failure(res, context) {
  const text2 = await res.text().catch(() => "");
  let detail = text2.slice(0, 200);
  try {
    detail = JSON.parse(text2).error?.message || detail;
  } catch {
  }
  return new DriveApiError(`Google Drive ${context} failed (${res.status}): ${detail}`, res.status);
}
var DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
function parseDriveFolderId(input) {
  const value = input.trim();
  if (DRIVE_ID_RE.test(value)) return value;
  const match = value.match(/\/folders\/([A-Za-z0-9_-]{10,200})/) || value.match(/[?&]id=([A-Za-z0-9_-]{10,200})/);
  return match ? match[1] : null;
}
async function getDriveFolder(folderId) {
  if (!DRIVE_ID_RE.test(folderId)) throw new Error("Invalid Drive folder id");
  const params = new URLSearchParams({ fields: "id,name,mimeType", supportsAllDrives: "true" });
  const res = await driveFetch(`${DRIVE_API}/files/${folderId}?${params}`);
  if (!res.ok) throw await failure(res, "folder lookup");
  const data = await res.json();
  if (data.mimeType !== FOLDER_MIME) throw new Error(`Drive item ${data.name} is not a folder`);
  return { id: data.id, name: data.name };
}
async function listDriveChildren(folderId) {
  if (!DRIVE_ID_RE.test(folderId)) throw new Error("Invalid Drive folder id");
  const out = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id,name,mimeType,size,modifiedTime)",
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true"
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await driveFetch(`${DRIVE_API}/files?${params}`);
    if (!res.ok) throw await failure(res, "folder listing");
    const page = await res.json();
    for (const f of page.files ?? []) {
      out.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        size: f.size !== void 0 ? Number(f.size) : null,
        modifiedTime: f.modifiedTime ?? null
      });
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}
async function downloadDriveFile(fileId) {
  if (!DRIVE_ID_RE.test(fileId)) throw new Error("Invalid Drive file id");
  const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media&supportsAllDrives=true`);
  if (!res.ok) throw await failure(res, "download");
  return Buffer.from(await res.arrayBuffer());
}

// server/driveMigration.ts
var CONCURRENCY2 = Math.min(Math.max(Number(process.env.IMAGEFLOW_MIGRATION_CONCURRENCY) || 4, 1), 12);
var MAX_ATTEMPTS = 8;
var BACKOFF_S = [30, 60, 120, 300, 600, 900];
var IDLE_POLL_MS = 15e3;
var ensurePromise3 = null;
async function ensureMigrationTables() {
  if (!isDatabaseConfigured()) return;
  if (!ensurePromise3) {
    ensurePromise3 = (async () => {
      const client = await getPool().connect();
      try {
        if (!startupDdlEnabled()) {
          await assertObjects(client, DRIVE_MIGRATION_OBJECTS);
          return;
        }
        await client.query("SELECT pg_advisory_lock($1)", [874203153]);
        try {
          await client.query(`
            CREATE TABLE IF NOT EXISTS imageflow_drive_migration_runs (
              id text PRIMARY KEY,
              status text NOT NULL,
              root_folder_id text NOT NULL,
              root_folder_name text,
              skip_folders jsonb NOT NULL DEFAULT '[]'::jsonb,
              plan jsonb,
              error text,
              cleanup_checked_in integer NOT NULL DEFAULT 0,
              cleanup_failed integer NOT NULL DEFAULT 0,
              started_by text NOT NULL,
              created_at timestamptz NOT NULL DEFAULT now(),
              updated_at timestamptz NOT NULL DEFAULT now(),
              started_at timestamptz,
              completed_at timestamptz
            );
            CREATE TABLE IF NOT EXISTS imageflow_drive_migration_items (
              id bigserial PRIMARY KEY,
              run_id text NOT NULL REFERENCES imageflow_drive_migration_runs(id) ON DELETE CASCADE,
              drive_file_id text NOT NULL,
              drive_path text NOT NULL,
              mime_type text,
              size_bytes bigint,
              drive_modified_at timestamptz,
              kind text NOT NULL,
              dept text,
              customer text,
              target_folder text,
              file_name text,
              status text NOT NULL,
              attempts integer NOT NULL DEFAULT 0,
              next_attempt_at timestamptz NOT NULL DEFAULT now(),
              locked_until timestamptz,
              last_error text,
              sharepoint_item_id text,
              web_url text,
              created_at timestamptz NOT NULL DEFAULT now(),
              updated_at timestamptz NOT NULL DEFAULT now(),
              UNIQUE (run_id, drive_file_id)
            );
            CREATE INDEX IF NOT EXISTS imageflow_drive_migration_items_claim_idx
              ON imageflow_drive_migration_items (run_id, status, next_attempt_at);
          `);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [874203153]);
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      ensurePromise3 = null;
      throw err;
    });
  }
  await ensurePromise3;
}
async function latestRun() {
  const res = await getPool().query(
    `SELECT * FROM imageflow_drive_migration_runs ORDER BY created_at DESC LIMIT 1`
  );
  return res.rows[0] ?? null;
}
async function setRun(id, fields) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const values = keys.map((k) => {
    const v = fields[k];
    return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
  });
  await getPool().query(
    `UPDATE imageflow_drive_migration_runs SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
    [id, ...values]
  );
}
var MigrationConflictError = class extends Error {
};
async function startScan(rootFolderId, skipFolders, startedBy) {
  await ensureMigrationTables();
  const busy = await getPool().query(
    `SELECT id, status FROM imageflow_drive_migration_runs WHERE status IN ('scanning','running') LIMIT 1`
  );
  if (busy.rows[0]) {
    throw new MigrationConflictError(`A migration is already ${busy.rows[0].status}. Pause it before scanning again.`);
  }
  await getPool().query(
    `UPDATE imageflow_drive_migration_runs SET status = 'cancelled', updated_at = now() WHERE status IN ('scanned','paused')`
  );
  const id = randomUUID4();
  await getPool().query(
    `INSERT INTO imageflow_drive_migration_runs (id, status, root_folder_id, skip_folders, started_by)
     VALUES ($1, 'scanning', $2, $3::jsonb, $4)`,
    [id, rootFolderId, JSON.stringify(skipFolders), startedBy]
  );
  void runScan(id, rootFolderId, skipFolders).catch(async (err) => {
    console.error("[migration] scan failed:", err);
    await setRun(id, { status: "failed", error: String(err?.message ?? err).slice(0, 500) }).catch(() => {
    });
  });
  return id;
}
async function insertItems(runId, rows) {
  if (rows.length === 0) return;
  const values = [];
  const tuples = rows.map((r, i) => {
    const b = i * 13;
    values.push(
      runId,
      r.driveFileId,
      r.drivePath,
      r.mimeType,
      r.size,
      r.modified,
      r.kind,
      r.dept,
      r.customer,
      r.targetFolder,
      r.fileName,
      r.status,
      r.lastError
    );
    return `(${Array.from({ length: 13 }, (_, j) => `$${b + j + 1}`).join(",")})`;
  });
  await getPool().query(
    `INSERT INTO imageflow_drive_migration_items
       (run_id, drive_file_id, drive_path, mime_type, size_bytes, drive_modified_at, kind,
        dept, customer, target_folder, file_name, status, last_error)
     VALUES ${tuples.join(",")}
     ON CONFLICT (run_id, drive_file_id) DO NOTHING`,
    values
  );
}
async function runScan(runId, rootFolderId, skipFolders) {
  const root = await getDriveFolder(rootFolderId);
  await setRun(runId, { root_folder_name: root.name });
  const existingByDept = {};
  for (const dept of DEPARTMENTS) existingByDept[dept] = await listSharePointSubfolders(dept);
  const { renames, conflicts } = planRenames(existingByDept);
  const afterRename = {};
  for (const dept of DEPARTMENTS) {
    afterRename[dept] = existingByDept[dept].map(
      (n) => renames.find((r) => r.dept === dept && r.from === n)?.to ?? n
    );
  }
  const skipKeys = new Set(skipFolders.map(nameKey).filter(Boolean));
  const plan = {
    rootName: root.name,
    totals: { files: 0, photos: 0, mapped: 0, oldPhotos: 0, skipped: 0, bytes: 0 },
    byDept: {},
    customers: [],
    oldPhotoFolders: [],
    skippedReasons: {},
    skippedTopLevel: [],
    renames,
    renameConflicts: conflicts,
    scanErrors: []
  };
  const customers = /* @__PURE__ */ new Map();
  const oldFolders = /* @__PURE__ */ new Map();
  const takenNames = /* @__PURE__ */ new Set();
  let pending = [];
  const queue = [{ id: root.id, folders: [] }];
  const walkOne = async (node) => {
    let children;
    try {
      children = await listDriveChildren(node.id);
    } catch (err) {
      if (plan.scanErrors.length < 50) plan.scanErrors.push(`${node.folders.join("/") || root.name}: ${err.message}`);
      return;
    }
    for (const child of children) {
      if (child.mimeType === FOLDER_MIME) {
        if (node.folders.length === 0 && skipKeys.has(nameKey(child.name))) {
          plan.skippedTopLevel.push(child.name);
          continue;
        }
        queue.push({ id: child.id, folders: [...node.folders, child.name] });
        continue;
      }
      plan.totals.files++;
      const drivePath = [...node.folders, child.name].join("/");
      const cls = classifyDriveFile(child.name, child.mimeType);
      const base = {
        driveFileId: child.id,
        drivePath,
        mimeType: child.mimeType,
        size: child.size,
        modified: child.modifiedTime
      };
      if (!cls.copy) {
        plan.totals.skipped++;
        plan.skippedReasons[cls.reason] = (plan.skippedReasons[cls.reason] ?? 0) + 1;
        pending.push({ ...base, kind: "not_photo", dept: null, customer: null, targetFolder: null, fileName: null, status: "skipped", lastError: cls.reason });
        continue;
      }
      plan.totals.photos++;
      plan.totals.bytes += child.size ?? 0;
      const target = mapDrivePath(node.folders);
      if (target.kind === "mapped") {
        const resolved = resolveCustomerFolder(target.driveCustomer, afterRename[target.dept]);
        const folder = [target.dept, resolved.name, target.workOrder, ...target.subfolders].join("/");
        const fileName = uniqueFileName(folder, normalizePhotoName(child.name, child.mimeType), takenNames);
        plan.totals.mapped++;
        plan.byDept[target.dept] = (plan.byDept[target.dept] ?? 0) + 1;
        const ck = `${target.dept}|${resolved.name}`;
        const entry = customers.get(ck) ?? { drive: target.driveCustomer, dept: target.dept, target: resolved.name, existing: resolved.existing, files: 0 };
        entry.files++;
        customers.set(ck, entry);
        pending.push({ ...base, kind: "mapped", dept: target.dept, customer: resolved.name, targetFolder: folder, fileName, status: "pending", lastError: null });
      } else {
        const fileName = uniqueFileName(target.folder, normalizePhotoName(child.name, child.mimeType), takenNames);
        plan.totals.oldPhotos++;
        const group = target.folder.split("/").slice(0, 3).join("/");
        oldFolders.set(group, (oldFolders.get(group) ?? 0) + 1);
        pending.push({ ...base, kind: "old_photos", dept: null, customer: null, targetFolder: target.folder, fileName, status: "pending", lastError: null });
      }
    }
    if (pending.length >= 500) {
      const batch = pending;
      pending = [];
      await insertItems(runId, batch);
    }
  };
  let lastBeat = Date.now();
  while (queue.length > 0) {
    const batch = queue.splice(0, 4);
    await Promise.all(batch.map(walkOne));
    if (Date.now() - lastBeat > 3e4) {
      lastBeat = Date.now();
      await getPool().query(`UPDATE imageflow_drive_migration_runs SET updated_at = now() WHERE id = $1`, [runId]);
    }
  }
  await insertItems(runId, pending);
  plan.customers = Array.from(customers.values()).sort((a, b) => a.target.localeCompare(b.target) || a.dept.localeCompare(b.dept));
  plan.oldPhotoFolders = Array.from(oldFolders.entries()).map(([path3, files]) => ({ path: path3, files })).sort((a, b) => a.path.localeCompare(b.path));
  await setRun(runId, { status: "scanned", plan });
  console.log(`[migration] scan ${runId} done: ${plan.totals.photos} photos (${plan.totals.mapped} mapped, ${plan.totals.oldPhotos} \u2192 Old Photos), ${plan.totals.skipped} skipped`);
}
async function startOrResume() {
  await ensureMigrationTables();
  const run = await latestRun();
  if (!run || !["scanned", "paused", "completed"].includes(run.status)) {
    throw new MigrationConflictError(run ? `Cannot start a run that is ${run.status}.` : "Scan Google Drive first.");
  }
  if (run.status === "scanned" && run.plan && !run.plan.renameResults) {
    const results = [];
    for (const r of run.plan.renames) {
      try {
        await renameSharePointFolder(`${r.dept}/${r.from}`, r.to);
        results.push({ ...r, ok: true });
      } catch (err) {
        results.push({ ...r, ok: false, error: err.message.slice(0, 200) });
      }
    }
    await setRun(run.id, { plan: { ...run.plan, renameResults: results } });
  }
  await setRun(run.id, { status: "running", started_at: run.started_at ?? (/* @__PURE__ */ new Date()).toISOString(), completed_at: null });
  kickMigrationWorker();
  return await latestRun();
}
async function pauseRun() {
  await ensureMigrationTables();
  await getPool().query(
    `UPDATE imageflow_drive_migration_runs SET status = 'paused', updated_at = now() WHERE status = 'running'`
  );
}
async function retryFailed() {
  await ensureMigrationTables();
  const run = await latestRun();
  if (!run) return 0;
  const res = await getPool().query(
    `UPDATE imageflow_drive_migration_items
        SET status = 'pending', attempts = 0, next_attempt_at = now(), last_error = NULL, updated_at = now()
      WHERE run_id = $1 AND status = 'failed'`,
    [run.id]
  );
  if (run.status === "completed" && (res.rowCount ?? 0) > 0) {
    await setRun(run.id, { status: "running", completed_at: null });
    kickMigrationWorker();
  }
  return res.rowCount ?? 0;
}
var workerActive = false;
var sweptFolders = /* @__PURE__ */ new Set();
function kickMigrationWorker() {
  if (!isJobEnabled("ENABLE_DRIVE_MIGRATION_WORKER")) return;
  if (workerActive || !isDatabaseConfigured() || isSchedulingStopped()) return;
  workerActive = true;
  void (async () => {
    const lock = await acquireJobLock("driveMigration", 874203205);
    if (!lock) return;
    try {
      await workerLoop();
      await lock.release();
    } catch (err) {
      console.error("[migration] worker crashed:", err);
      await lock.release(err);
    }
  })().finally(() => {
    workerActive = false;
  });
}
function sleep3(ms) {
  return new Promise((resolve2) => {
    const step = 250;
    let left = ms;
    const tick = () => {
      if (left <= 0 || isSchedulingStopped()) {
        resolve2();
        return;
      }
      const wait = Math.min(step, left);
      left -= wait;
      setTimeout(tick, wait);
    };
    tick();
  });
}
async function workerLoop() {
  for (; ; ) {
    if (isSchedulingStopped()) return;
    const run = (await getPool().query(
      `SELECT * FROM imageflow_drive_migration_runs WHERE status = 'running' ORDER BY created_at DESC LIMIT 1`
    )).rows[0];
    if (!run) return;
    const claimed = await getPool().query(
      `UPDATE imageflow_drive_migration_items
          SET status = 'copying', attempts = attempts + 1,
              locked_until = now() + interval '10 minutes', updated_at = now()
        WHERE id IN (
          SELECT id FROM imageflow_drive_migration_items
           WHERE run_id = $1
             AND ((status = 'pending' AND next_attempt_at <= now())
               OR (status = 'copying' AND locked_until < now()))
           ORDER BY id
           LIMIT $2
           FOR UPDATE SKIP LOCKED)
        RETURNING id, run_id, drive_file_id, drive_path, target_folder, file_name, attempts, sharepoint_item_id`,
      [run.id, CONCURRENCY2]
    );
    if (claimed.rows.length === 0) {
      const left = await getPool().query(
        `SELECT count(*)::int AS n FROM imageflow_drive_migration_items WHERE run_id = $1 AND status IN ('pending','copying')`,
        [run.id]
      );
      if (left.rows[0].n === 0) {
        await getPool().query(
          `UPDATE imageflow_drive_migration_runs SET status = 'completed', completed_at = now(), updated_at = now()
            WHERE id = $1 AND status = 'running'`,
          [run.id]
        );
        console.log(`[migration] run ${run.id} completed`);
        return;
      }
      await sleep3(IDLE_POLL_MS);
      continue;
    }
    await Promise.all(claimed.rows.map((item) => processItem(item)));
  }
}
async function finishItem(id, status, itemId, webUrl, note = null) {
  await getPool().query(
    `UPDATE imageflow_drive_migration_items
        SET status = $2, sharepoint_item_id = COALESCE($3, sharepoint_item_id), web_url = COALESCE($4, web_url),
            last_error = $5, locked_until = NULL, updated_at = now()
      WHERE id = $1`,
    [id, status, itemId, webUrl, note]
  );
}
async function sweepFolderOnce(runId, folder) {
  const key = `${runId}|${folder}`;
  if (sweptFolders.has(key)) return;
  sweptFolders.add(key);
  try {
    const result = await checkInFolderCheckouts(folder);
    if (result.checkedIn || result.failed) {
      await getPool().query(
        `UPDATE imageflow_drive_migration_runs
            SET cleanup_checked_in = cleanup_checked_in + $2, cleanup_failed = cleanup_failed + $3, updated_at = now()
          WHERE id = $1`,
        [runId, result.checkedIn, result.failed]
      );
      if (result.errors.length) console.warn(`[migration] cleanup in ${folder}:`, result.errors);
    }
  } catch (err) {
    sweptFolders.delete(key);
    console.warn(`[migration] cleanup sweep of ${folder} failed:`, err.message);
  }
}
function classifyMigrationError(err) {
  if (err instanceof DriveApiError) {
    if (/token request failed/i.test(err.message)) return "blocked";
    if (err.status === 404) return "permanent";
    if (err.status === 403) return /rateLimit/i.test(err.message) ? "transient" : "permanent";
    if (err.status === 400) return "permanent";
    return "transient";
  }
  const kind = classifyUploadError(err);
  return kind === "checkin" ? "transient" : kind;
}
async function processItem(item) {
  const target = `${item.target_folder}/${item.file_name}`;
  try {
    await sweepFolderOnce(item.run_id, item.target_folder);
    const existing = await lookupSharePointFile(target);
    if (existing) {
      let webUrl = existing.webUrl ?? null;
      if (existing.checkedOut) {
        webUrl = (await checkInAnyCheckout(existing.id, `ImageFlow migration: ${item.file_name}`)).webUrl ?? webUrl;
      }
      await finishItem(item.id, item.sharepoint_item_id ? "done" : "exists", existing.id, webUrl);
      return;
    }
    const bytes = await downloadDriveFile(item.drive_file_id);
    const uploaded = await uploadFileToSharePointFolder(item.target_folder, item.file_name, bytes);
    await finishItem(item.id, "done", uploaded.itemId, uploaded.webUrl ?? null);
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    if (err instanceof SharePointCheckinError) {
      await getPool().query(
        `UPDATE imageflow_drive_migration_items
            SET status = 'pending', sharepoint_item_id = $2, next_attempt_at = now() + interval '120 seconds',
                last_error = $3, locked_until = NULL, updated_at = now()
          WHERE id = $1`,
        [item.id, err.itemId, `Uploaded, check-in pending: ${message}`]
      );
      return;
    }
    const kind = classifyMigrationError(err);
    if (kind === "permanent" || item.attempts >= MAX_ATTEMPTS) {
      await finishItem(item.id, "failed", null, null, message);
      return;
    }
    const delay = kind === "blocked" ? 300 : BACKOFF_S[Math.min(item.attempts - 1, BACKOFF_S.length - 1)];
    await getPool().query(
      `UPDATE imageflow_drive_migration_items
          SET status = 'pending', attempts = attempts - $4, next_attempt_at = now() + ($2 || ' seconds')::interval,
              last_error = $3, locked_until = NULL, updated_at = now()
        WHERE id = $1`,
      [item.id, String(delay), message, kind === "blocked" ? 1 : 0]
    );
  }
}
async function startDriveMigrationWorker() {
  if (!isJobEnabled("ENABLE_DRIVE_MIGRATION_WORKER")) {
    console.log("[cron] driveMigration disabled");
    return;
  }
  if (!isDatabaseConfigured()) return;
  try {
    await ensureMigrationTables();
    await getPool().query(
      `UPDATE imageflow_drive_migration_runs
          SET status = 'failed', error = 'Scan interrupted by a restart \u2014 scan again.', updated_at = now()
        WHERE status = 'scanning' AND updated_at < now() - interval '2 minutes'`
    );
    kickMigrationWorker();
  } catch (err) {
    console.error("[migration] startup failed:", err);
  }
}
async function getMigrationOverview() {
  const drive = getDriveReaderStatus();
  const base = {
    drive,
    defaultRootFolderId: process.env.GDRIVE_MIGRATION_ROOT_ID?.trim() || null,
    workerActive,
    concurrency: CONCURRENCY2
  };
  if (!isDatabaseConfigured()) return { ...base, databaseConfigured: false, run: null };
  await ensureMigrationTables();
  const run = await latestRun();
  if (!run) return { ...base, databaseConfigured: true, run: null };
  const counts = await getPool().query(
    `SELECT status, count(*)::int AS n, sum(size_bytes)::text AS bytes
       FROM imageflow_drive_migration_items WHERE run_id = $1 GROUP BY status`,
    [run.id]
  );
  const byStatus = {};
  let bytesCopied = 0;
  for (const row of counts.rows) {
    byStatus[row.status] = row.n;
    if (row.status === "done") bytesCopied = Number(row.bytes ?? 0);
  }
  return { ...base, databaseConfigured: true, run: { ...run, counts: byStatus, bytesCopied } };
}
var SORTS = {
  drive_path: "drive_path",
  target: "target_folder",
  status: "status",
  size: "size_bytes",
  attempts: "attempts",
  updated: "updated_at"
};
async function listMigrationItems(opts) {
  await ensureMigrationTables();
  const run = await latestRun();
  if (!run) return { items: [], total: 0, page: 1, pageSize: 50 };
  const where = ["run_id = $1"];
  const params = [run.id];
  if (opts.status && /^[a-z_]+$/.test(opts.status)) {
    params.push(opts.status);
    where.push(`status = $${params.length}`);
  }
  if (opts.kind && /^[a-z_]+$/.test(opts.kind)) {
    params.push(opts.kind);
    where.push(`kind = $${params.length}`);
  }
  if (opts.q?.trim()) {
    params.push(`%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const p = `$${params.length}`;
    where.push(`(drive_path ILIKE ${p} OR target_folder ILIKE ${p} OR file_name ILIKE ${p} OR last_error ILIKE ${p})`);
  }
  const sortCol = SORTS[opts.sort ?? ""] ?? "id";
  const dir = opts.dir === "desc" ? "DESC" : "ASC";
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 10), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const whereSql = where.join(" AND ");
  const total = await getPool().query(`SELECT count(*)::int AS n FROM imageflow_drive_migration_items WHERE ${whereSql}`, params);
  const rows = await getPool().query(
    `SELECT id, drive_path, kind, target_folder, file_name, status, attempts, last_error, size_bytes, web_url, updated_at
       FROM imageflow_drive_migration_items
      WHERE ${whereSql}
      ORDER BY ${sortCol} ${dir} NULLS LAST, id ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params
  );
  return { items: rows.rows, total: total.rows[0].n, page, pageSize };
}

// server/partOverrides.ts
var MAX_PART = 100;
var MAX_REV = 20;
var NON_PART_RE = /SERVICE\s*CHARGE|FREIGHT|EXPEDITE/i;
function normalize(code) {
  return code.toUpperCase().replace(/\s+/g, "");
}
function nonPartCodes() {
  const raw = process.env.IMAGEFLOW_NON_PART_CODES?.trim() || "CCSERVICECHARGE";
  return new Set(raw.split(",").map((c) => normalize(c)).filter(Boolean));
}
function isNonPartCode(code) {
  return nonPartCodes().has(normalize(code)) || NON_PART_RE.test(code);
}
var ensurePromise4 = null;
async function ensurePartOverridesTable() {
  if (!isDatabaseConfigured()) return;
  if (!ensurePromise4) {
    ensurePromise4 = (async () => {
      const client = await getPool().connect();
      try {
        if (!startupDdlEnabled()) {
          await assertObjects(client, PART_OVERRIDE_OBJECTS);
          return;
        }
        await client.query("SELECT pg_advisory_lock($1)", [874203154]);
        try {
          await client.query(`
            CREATE TABLE IF NOT EXISTS imageflow_part_overrides (
              id bigserial PRIMARY KEY,
              work_order_number text NOT NULL,
              part_number text NOT NULL,
              rev text NOT NULL DEFAULT '',
              customer_name text NOT NULL DEFAULT '',
              created_by_id text NOT NULL,
              created_by_email text NOT NULL DEFAULT '',
              created_by_name text NOT NULL DEFAULT '',
              created_at timestamptz NOT NULL DEFAULT now(),
              last_used_at timestamptz NOT NULL DEFAULT now(),
              use_count integer NOT NULL DEFAULT 1,
              UNIQUE (work_order_number, part_number, rev)
            );
          `);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [874203154]);
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      ensurePromise4 = null;
      throw err;
    });
  }
  await ensurePromise4;
}
function sameKey(a, b) {
  return normalize(a.partNumber) === normalize(b.partNumber) && normalize(a.rev) === normalize(b.rev);
}
async function listPartOptions(workOrder, viewer) {
  const excel = getPartNumbersByWorkOrder(workOrder).map((p) => ({
    ...p,
    source: "excel",
    nonPart: isNonPartCode(p.partNumber)
  }));
  if (!isDatabaseConfigured()) return excel;
  let rows = [];
  try {
    await ensurePartOverridesTable();
    rows = (await getPool().query(
      `SELECT id::text AS id, part_number, rev, customer_name, created_by_id, created_by_name
           FROM imageflow_part_overrides
          WHERE work_order_number = $1
          ORDER BY last_used_at DESC
          LIMIT 50`,
      [workOrder]
    )).rows;
  } catch (err) {
    console.warn("[parts] could not read manual part numbers:", err.message);
  }
  const manual = rows.map((r) => ({
    partNumber: r.part_number,
    rev: r.rev,
    customerName: r.customer_name || excel[0]?.customerName || "",
    source: "manual",
    nonPart: false,
    id: r.id,
    addedBy: r.created_by_name,
    canDelete: viewer.isAdmin || viewer.userId !== null && viewer.userId === r.created_by_id
  })).filter((m) => !excel.some((e) => sameKey(e, m)));
  return [...excel, ...manual];
}
async function recordManualPart(input) {
  if (!isDatabaseConfigured()) return "skipped";
  const workOrder = input.workOrderNumber.trim();
  const partNumber = input.partNumber.trim().slice(0, MAX_PART);
  const rev = input.rev.trim().slice(0, MAX_REV);
  if (!workOrder || !partNumber || isNonPartCode(partNumber)) return "skipped";
  const excel = getPartNumbersByWorkOrder(workOrder);
  if (excel.some((e) => sameKey(e, { partNumber, rev }))) return "skipped";
  await ensurePartOverridesTable();
  await getPool().query(
    `INSERT INTO imageflow_part_overrides
       (work_order_number, part_number, rev, customer_name, created_by_id, created_by_email, created_by_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (work_order_number, part_number, rev)
     DO UPDATE SET use_count = imageflow_part_overrides.use_count + 1,
                   last_used_at = now(),
                   customer_name = EXCLUDED.customer_name`,
    [workOrder, partNumber, rev, input.customerName.trim().slice(0, 200), input.userId, input.userEmail, input.userName]
  );
  return "saved";
}
async function recordManualPartSafely(input) {
  try {
    await recordManualPart(input);
  } catch (err) {
    console.warn("[parts] could not save manual part number:", err.message);
  }
}
async function deleteManualPart(workOrder, id, viewer) {
  await ensurePartOverridesTable();
  const found = await getPool().query(
    `SELECT created_by_id FROM imageflow_part_overrides WHERE id = $1 AND work_order_number = $2`,
    [id, workOrder]
  );
  const row = found.rows[0];
  if (!row) return "not_found";
  if (!viewer.isAdmin && viewer.userId !== row.created_by_id) return "forbidden";
  await getPool().query(`DELETE FROM imageflow_part_overrides WHERE id = $1`, [id]);
  return "deleted";
}

// server/customWorkOrders.ts
var NO_CUSTOMER_FOLDER = "No Customer";
var WO_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
var LOCK_KEY = 874203155;
var CustomWorkOrderError = class extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
};
function workOrderKey(wo) {
  const trimmed = wo.trim().toUpperCase().replace(/\s+/g, " ");
  return /[1-9]/.test(trimmed) ? trimmed.replace(/0+$/, "") : trimmed;
}
var ensurePromise5 = null;
async function ensureCustomWorkOrdersTable() {
  if (!isDatabaseConfigured()) return;
  if (!ensurePromise5) {
    ensurePromise5 = (async () => {
      const client = await getPool().connect();
      try {
        if (!startupDdlEnabled()) {
          await assertObjects(client, CUSTOM_WORK_ORDER_OBJECTS);
          return;
        }
        await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
        try {
          await client.query(`
            CREATE TABLE IF NOT EXISTS imageflow_custom_work_orders (
              id bigserial PRIMARY KEY,
              work_order_number text NOT NULL,
              work_order_key text NOT NULL UNIQUE,
              customer_name text NOT NULL DEFAULT '',
              part_number text NOT NULL DEFAULT '',
              rev text NOT NULL DEFAULT '',
              note text NOT NULL DEFAULT '',
              created_by_id text NOT NULL,
              created_by_email text NOT NULL DEFAULT '',
              created_by_name text NOT NULL DEFAULT '',
              created_at timestamptz NOT NULL DEFAULT now()
            );
          `);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      ensurePromise5 = null;
      throw err;
    });
  }
  await ensurePromise5;
}
function toDto3(r, viewer) {
  return {
    id: r.id,
    workOrderNumber: r.work_order_number,
    customerName: r.customer_name,
    partNumber: r.part_number,
    rev: r.rev,
    note: r.note,
    createdBy: r.created_by_name,
    createdAt: new Date(r.created_at).toISOString(),
    canDelete: viewer.isAdmin || viewer.userId !== null && viewer.userId === r.created_by_id
  };
}
var SELECT_COLUMNS = `id::text AS id, work_order_number, customer_name, part_number, rev, note,
  created_by_id, created_by_name, created_at`;
async function listCustomWorkOrders(viewer) {
  if (!isDatabaseConfigured()) return [];
  await ensureCustomWorkOrdersTable();
  const { rows } = await getPool().query(
    `SELECT ${SELECT_COLUMNS} FROM imageflow_custom_work_orders ORDER BY created_at DESC LIMIT 2000`
  );
  return rows.map((r) => toDto3(r, viewer));
}
async function findCustomWorkOrder(workOrder) {
  if (!isDatabaseConfigured() || !workOrder.trim()) return null;
  await ensureCustomWorkOrdersTable();
  const { rows } = await getPool().query(
    `SELECT ${SELECT_COLUMNS} FROM imageflow_custom_work_orders WHERE work_order_key = $1`,
    [workOrderKey(workOrder)]
  );
  return rows[0] ? toDto3(rows[0], { userId: null, isAdmin: false }) : null;
}
var clip = (v, max) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
async function createCustomWorkOrder(input, viewer) {
  if (!isDatabaseConfigured()) throw new CustomWorkOrderError("Custom work orders need the database (DATABASE_URL).", 503);
  const workOrderNumber = clip(input.workOrderNumber, 40);
  if (!WO_RE.test(workOrderNumber)) {
    throw new CustomWorkOrderError(
      "Work order # must be 1\u201340 characters: letters, numbers, spaces, dot, dash or underscore.",
      400
    );
  }
  const key = workOrderKey(workOrderNumber);
  if (getAllWorkOrders().some((wo) => workOrderKey(wo) === key)) {
    throw new CustomWorkOrderError(`${workOrderNumber} is already a Sage work order \u2014 pick it from the list.`, 409);
  }
  await ensureCustomWorkOrdersTable();
  const { rows } = await getPool().query(
    `INSERT INTO imageflow_custom_work_orders
       (work_order_number, work_order_key, customer_name, part_number, rev, note,
        created_by_id, created_by_email, created_by_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (work_order_key) DO NOTHING
     RETURNING ${SELECT_COLUMNS}`,
    [
      workOrderNumber,
      key,
      clip(input.customerName, 200),
      clip(input.partNumber, 100),
      clip(input.rev, 20),
      clip(input.note, 500),
      input.userId,
      input.userEmail,
      input.userName
    ]
  );
  if (!rows[0]) throw new CustomWorkOrderError(`Custom work order ${workOrderNumber} already exists.`, 409);
  return toDto3(rows[0], viewer);
}
async function deleteCustomWorkOrder(id, viewer) {
  await ensureCustomWorkOrdersTable();
  const found = await getPool().query(
    `SELECT created_by_id FROM imageflow_custom_work_orders WHERE id = $1`,
    [id]
  );
  const row = found.rows[0];
  if (!row) return "not_found";
  if (!viewer.isAdmin && viewer.userId !== row.created_by_id) return "forbidden";
  await getPool().query(`DELETE FROM imageflow_custom_work_orders WHERE id = $1`, [id]);
  return "deleted";
}

// server/routes.ts
var JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var MAX_STATUS_IDS = 100;
var CLIENT_EVENTS = /* @__PURE__ */ new Set(["storage_problem", "blob_unreadable", "send_error", "camera_reload"]);
var CLIENT_EVENT_MAX_BYTES = 4096;
var CLIENT_EVENT_WINDOW_MS = 10 * 60 * 1e3;
var CLIENT_EVENT_LIMIT = 30;
var clientEventCounts = /* @__PURE__ */ new Map();
function allowClientEvent(userId) {
  const now = Date.now();
  const entry = clientEventCounts.get(userId);
  if (!entry || now - entry.windowStart > CLIENT_EVENT_WINDOW_MS) {
    if (clientEventCounts.size > 5e3) clientEventCounts.clear();
    clientEventCounts.set(userId, { count: 1, windowStart: now });
    return true;
  }
  entry.count += 1;
  return entry.count <= CLIENT_EVENT_LIMIT;
}
function userIdOf(req) {
  const user = req.aceSsoUser;
  return user?.id || user?.sub || null;
}
function isImageflowAdmin(req) {
  return isImageflowAdminUser(req.aceSsoUser);
}
function parseClientInfo(req) {
  const info = {};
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
    }
  }
  return Object.keys(info).length ? info : null;
}
function markRequestStart(req, _res, next) {
  req.imageflowStartedAt = Date.now();
  next();
}
async function handleStageJob(req, res) {
  if (!isDatabaseConfigured()) {
    return res.status(503).json({
      error: "Staging queue unavailable",
      message: "DATABASE_URL is not configured; use the direct upload route.",
      fallback: "sync"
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
  const user = req.aceSsoUser;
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
      receivedMs: Date.now() - (req.imageflowStartedAt ?? Date.now())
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
        userName: user.name || user.email || "Unknown User"
      });
      console.log(
        `[upload] staged ${JSON.stringify({ id: staged.row.id, bytes: req.file.size, receivedMs: Date.now() - (req.imageflowStartedAt ?? Date.now()) })}`
      );
      kickUploadWorker();
      res.locals.auditRecord = { type: "upload", id: staged.row.id, label: fileName };
    } else {
      req.imageflowAuditSkip = true;
    }
    res.status(202).json(staged.row);
  } catch (error) {
    console.error("[upload] stage failed:", error);
    res.status(500).json({ error: "Could not stage upload", message: error?.message || String(error) });
  }
}
var MAX_IMAGE_BYTES = 25 * 1024 * 1024;
var MAX_VIDEO_BYTES = 100 * 1024 * 1024;
var VIDEO_TYPE_RE = /^video\/(mp4|webm|quicktime)\b/i;
var VIDEO_EXTENSIONS = /* @__PURE__ */ new Set(["mp4", "webm", "mov", "m4v"]);
var upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_BYTES }
});
var requireImageflow = requireAceSsoApp("imageflow");
var MAX_EXCEL_BYTES = 50 * 1024 * 1024;
var excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_EXCEL_BYTES }
});
function acceptExcelFile(req, res, next) {
  excelUpload.single("excelFile")(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "File too large",
        message: "Excel files must be 50 MB or smaller."
      });
    }
    if (err) return next(err);
    next();
  });
}
async function handleExcelImport(req, res) {
  const user = req.aceSsoUser;
  const fileName = String(req.file?.originalname || "").slice(0, 300);
  const record = (outcome) => recordExcelImport({
    fileName: fileName || "unknown",
    sizeBytes: req.file?.size ?? 0,
    rowsProcessed: outcome.rowsProcessed,
    success: outcome.success,
    error: outcome.error ?? null,
    userId: userIdOf(req) || "unknown",
    userEmail: user.email || "unknown",
    userName: user.name || user.email || "Unknown User"
  }).catch((err) => {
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
    source: "manual upload"
  });
}
function acceptImageFile(req, res, next) {
  upload.single("imageFile")(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "File too large",
        message: "Videos must be 100 MB or smaller (about 2 minutes)."
      });
    }
    if (err) return next(err);
    next();
  });
}
function checkUploadFile(file) {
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
    message: "Only photos and videos (mp4, webm, mov) can be uploaded"
  };
}
async function resolveUploadMeta(body) {
  const str2 = (v) => typeof v === "string" ? v.trim() : "";
  const customerName = str2(body.customerName);
  const partNumber = str2(body.partNumber);
  const workOrderNumber = str2(body.workOrderNumber);
  if (!str2(body.dept) || !workOrderNumber || !str2(body.imageName)) {
    return { ok: false, error: "Missing required fields" };
  }
  if (customerName && partNumber) return { ok: true, customerName, partNumber };
  let custom = null;
  try {
    custom = await findCustomWorkOrder(workOrderNumber);
  } catch (err) {
    console.warn("[custom-wo] lookup failed:", err.message);
  }
  if (!custom) {
    return { ok: false, error: "Customer and Part # are required (only custom work orders can leave them blank)" };
  }
  return { ok: true, customerName: customerName || NO_CUSTOMER_FOLDER, partNumber };
}
function customWorkOrderError(res, error) {
  if (error instanceof CustomWorkOrderError) return res.status(error.status).json({ error: error.message });
  if (error instanceof SchemaValidationError) {
    return res.status(503).json({ error: error.message, missing: error.missing });
  }
  console.error("[custom-wo] request failed:", error);
  res.status(500).json({ error: error?.message || String(error) });
}
function sendIntegrationDisabled(res, integration, message) {
  return res.status(503).json(integrationDisabledPayload(integration, message));
}
async function ensureWorkOrderDataLoaded() {
  if (getAllWorkOrders().length > 0 || !isExcelSyncAvailable()) return;
  const syncResult = await checkForNewExcelFile();
  if (syncResult.success) {
    await reloadExcelData();
  }
}
function folderOnlyPath2(fullPath) {
  const parts = fullPath.split("/").filter(Boolean);
  if (parts.length <= 1) return fullPath;
  return parts.slice(0, -1).join("/");
}
async function handleImageUpload(req, res) {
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
      req.file.buffer
    );
    const user = req.aceSsoUser;
    await recordManualPartSafely({
      workOrderNumber: String(workOrderNumber),
      partNumber: String(partNumber ?? ""),
      rev: String(rev ?? ""),
      customerName: String(customerName),
      userId: user?.id || user?.sub || "unknown",
      userEmail: user?.email || "",
      userName: user?.name || user?.email || "Unknown User"
    });
    try {
      await recordUploadHistory({
        workOrderNumber: String(workOrderNumber),
        partNumber: String(partNumber ?? ""),
        rev: String(rev ?? ""),
        customerName: String(customerName),
        folderPath: folderOnlyPath2(result.path),
        fileName,
        webUrl: result.webUrl ?? null,
        dept: String(dept),
        userId: user?.id || user?.sub || "unknown",
        userEmail: user?.email || "unknown",
        userName: user?.name || user?.email || "Unknown User"
      });
    } catch (histErr) {
      console.warn("[uploadHistory] failed to record:", histErr?.message || histErr);
    }
    res.locals.auditRecord = { type: "upload", label: fileName };
    res.json(result);
  } catch (error) {
    if (error instanceof IntegrationDisabledError) {
      return sendIntegrationDisabled(res, error.integration, error.message);
    }
    console.error("SharePoint upload error:", error);
    const msg = error.message || "";
    const isAuthFailure = msg.includes("Missing required env var") || msg.includes("Azure token") || msg.includes("UNAUTHORIZED") || msg.includes("401") || msg.includes("403");
    if (isAuthFailure) {
      return res.status(401).json({
        error: "SharePoint not configured",
        message: msg || "SharePoint / Azure Graph credentials are missing or invalid. Check AZURE_* and SHAREPOINT_* env vars.",
        requiresAuth: true
      });
    }
    res.status(500).json({
      error: "Upload failed",
      message: msg || "Unknown upload error"
    });
  }
}
async function registerRoutes(app2) {
  app2.post(
    "/api/upload/sharepoint",
    requireImageflow,
    acceptImageFile,
    handleImageUpload
  );
  app2.post(
    "/api/upload/gdrive",
    requireImageflow,
    acceptImageFile,
    handleImageUpload
  );
  app2.post(
    "/api/upload/jobs",
    markRequestStart,
    requireImageflow,
    acceptImageFile,
    handleStageJob
  );
  app2.get("/api/upload/jobs", requireImageflow, async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    if (!isDatabaseConfigured()) return res.json({ items: [], databaseConfigured: false });
    const ids = String(req.query.ids || "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => JOB_ID_RE.test(s)).slice(0, MAX_STATUS_IDS);
    try {
      const items = await getUploadJobStatuses(userId, ids);
      res.json({ items, databaseConfigured: true });
    } catch (error) {
      console.error("[upload] status lookup failed:", error);
      res.status(500).json({ error: "Status lookup failed", message: error?.message || String(error) });
    }
  });
  app2.post("/api/upload/jobs/:id/retry", requireImageflow, async (req, res) => {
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
    } catch (error) {
      console.error("[upload] retry failed:", error);
      res.status(500).json({ error: "Retry failed", message: error?.message || String(error) });
    }
  });
  app2.post("/api/upload/client-events", requireImageflow, (req, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    if (JSON.stringify(req.body ?? {}).length > CLIENT_EVENT_MAX_BYTES) {
      return res.status(413).json({ error: "Event too large" });
    }
    if (!allowClientEvent(userId)) return res.status(429).json({ error: "Too many events" });
    const clean = (v, max) => typeof v === "string" ? v.replace(/[\r\n\t]+/g, " ").slice(0, max) : "";
    const event = clean(req.body?.event, 40);
    if (!CLIENT_EVENTS.has(event)) return res.status(400).json({ error: "Unknown event" });
    console.warn(
      `[upload-client] user=${clean(req.aceSsoUser?.email || userId, 120)} device=${clean(req.body?.device, 40)} online=${req.body?.online === false ? "no" : "yes"} event=${event} detail="${clean(req.body?.detail, 500)}" ua="${clean(req.body?.userAgent, 200)}"`
    );
    res.status(204).end();
  });
  app2.get("/api/upload/stats", requireImageflow, async (req, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
    try {
      const stats = await getUploadStats(days);
      res.json({ ...stats, worker: getUploadWorkerStatus() });
    } catch (error) {
      console.error("[upload] stats failed:", error);
      res.status(500).json({ error: "Stats failed", message: error?.message || String(error) });
    }
  });
  app2.post("/api/upload/checkin-sweep", requireImageflow, (req, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    if (!isSharePointIntegrationEnabled()) {
      return sendIntegrationDisabled(res, "sharepoint", "SharePoint is disabled");
    }
    const mode = String(req.query.mode || req.body?.mode || "recent") === "full" ? "full" : "recent";
    void runCheckinSweep(mode);
    res.status(202).json({ started: true, mode, lastSweep: getUploadWorkerStatus().lastSweep });
  });
  const requireMigrationAdmin = (req, res) => {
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
  const migrationIntegrationsReady = (res) => {
    if (!isGoogleDriveIntegrationEnabled()) {
      sendIntegrationDisabled(
        res,
        "google-drive",
        "Google Drive is disabled. The Replit connector does not run in Azure. Set GOOGLE_SERVICE_ACCOUNT_JSON for the migration."
      );
      return false;
    }
    if (!isSharePointIntegrationEnabled()) {
      sendIntegrationDisabled(res, "sharepoint", "SharePoint is disabled");
      return false;
    }
    return true;
  };
  const migrationError = (res, error) => {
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
  app2.get("/api/admin/drive-migration", requireImageflow, async (req, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json(await getMigrationOverview());
    } catch (error) {
      migrationError(res, error);
    }
  });
  app2.post("/api/admin/drive-migration/scan", requireImageflow, async (req, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    if (!getDriveReaderStatus().configured) {
      return res.status(400).json({ error: "GOOGLE_SERVICE_ACCOUNT_JSON is not configured on the server." });
    }
    const folderId = parseDriveFolderId(String(req.body?.rootFolder ?? process.env.GDRIVE_MIGRATION_ROOT_ID ?? ""));
    if (!folderId) return res.status(400).json({ error: "Enter the Google Drive folder link or ID of the ACE folder." });
    const skip = Array.isArray(req.body?.skipFolders) ? req.body.skipFolders.map((s) => String(s).trim().slice(0, 200)).filter(Boolean).slice(0, 200) : [];
    try {
      const runId = await startScan(folderId, skip, req.aceSsoUser?.email || userIdOf(req) || "unknown");
      res.status(202).json({ runId });
    } catch (error) {
      migrationError(res, error);
    }
  });
  app2.post("/api/admin/drive-migration/start", requireImageflow, async (req, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json(await startOrResume());
    } catch (error) {
      migrationError(res, error);
    }
  });
  app2.post("/api/admin/drive-migration/pause", requireImageflow, async (req, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      await pauseRun();
      res.json({ paused: true });
    } catch (error) {
      migrationError(res, error);
    }
  });
  app2.post("/api/admin/drive-migration/retry-failed", requireImageflow, async (req, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json({ retried: await retryFailed() });
    } catch (error) {
      migrationError(res, error);
    }
  });
  app2.get("/api/admin/drive-migration/items", requireImageflow, async (req, res) => {
    if (!requireMigrationAdmin(req, res)) return;
    if (!migrationIntegrationsReady(res)) return;
    try {
      res.json(
        await listMigrationItems({
          status: req.query.status ? String(req.query.status) : void 0,
          kind: req.query.kind ? String(req.query.kind) : void 0,
          q: req.query.q ? String(req.query.q).slice(0, 200) : void 0,
          sort: req.query.sort ? String(req.query.sort) : void 0,
          dir: req.query.dir ? String(req.query.dir) : void 0,
          page: Number(req.query.page) || 1,
          pageSize: Number(req.query.pageSize) || 50
        })
      );
    } catch (error) {
      migrationError(res, error);
    }
  });
  app2.get("/api/upload-history", requireImageflow, async (req, res) => {
    try {
      const scope = String(req.query.scope || "mine").toLowerCase();
      const user = req.aceSsoUser;
      const userId = user?.id || user?.sub;
      if (scope === "all") {
        const rows2 = await listUploadHistory({});
        return res.json({
          scope: "all",
          databaseConfigured: isDatabaseConfigured(),
          items: rows2
        });
      }
      if (!userId) {
        return res.status(401).json({ error: "Not authenticated" });
      }
      const rows = await listUploadHistory({ userId });
      res.json({
        scope: "mine",
        databaseConfigured: isDatabaseConfigured(),
        items: rows
      });
    } catch (error) {
      console.error("Error fetching upload history:", error);
      res.status(500).json({
        error: "Failed to fetch upload history",
        message: error.message || String(error),
        databaseConfigured: isDatabaseConfigured()
      });
    }
  });
  app2.get("/api/work-orders", requireImageflow, async (_req, res) => {
    try {
      await ensureWorkOrderDataLoaded();
      res.json(getAllWorkOrders());
    } catch (error) {
      console.error("Error fetching work orders:", error);
      res.status(500).json({ error: "Failed to fetch work orders" });
    }
  });
  app2.get("/api/custom-work-orders", requireImageflow, async (req, res) => {
    try {
      res.json({
        databaseConfigured: isDatabaseConfigured(),
        items: await listCustomWorkOrders({ userId: userIdOf(req), isAdmin: isImageflowAdmin(req) })
      });
    } catch (error) {
      customWorkOrderError(res, error);
    }
  });
  app2.post("/api/custom-work-orders", requireImageflow, async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    const user = req.aceSsoUser;
    const body = req.body ?? {};
    const str2 = (v) => typeof v === "string" ? v : "";
    try {
      await ensureWorkOrderDataLoaded();
      const created = await createCustomWorkOrder(
        {
          workOrderNumber: str2(body.workOrderNumber),
          customerName: str2(body.customerName),
          partNumber: str2(body.partNumber),
          rev: str2(body.rev),
          note: str2(body.note),
          userId,
          userEmail: user.email || "",
          userName: user.name || user.email || "Unknown User"
        },
        { userId, isAdmin: isImageflowAdmin(req) }
      );
      res.locals.auditRecord = { type: "custom_work_order", id: created.id, label: created.workOrderNumber };
      res.status(201).json(created);
    } catch (error) {
      customWorkOrderError(res, error);
    }
  });
  app2.delete("/api/custom-work-orders/:id", requireImageflow, async (req, res) => {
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
  app2.get("/api/part-numbers/:workOrder", requireImageflow, async (req, res) => {
    try {
      await ensureWorkOrderDataLoaded();
      const { workOrder } = req.params;
      res.json(await listPartOptions(workOrder, { userId: userIdOf(req), isAdmin: isImageflowAdmin(req) }));
    } catch (error) {
      console.error("Error fetching part numbers:", error);
      res.status(500).json({ error: "Failed to fetch part numbers" });
    }
  });
  app2.delete("/api/part-numbers/:workOrder/manual/:id", requireImageflow, async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "DATABASE_URL not set" });
    const id = String(req.params.id || "");
    if (!/^\d{1,18}$/.test(id)) return res.status(400).json({ error: "Invalid id" });
    try {
      const result = await deleteManualPart(req.params.workOrder, id, {
        userId: userIdOf(req),
        isAdmin: isImageflowAdmin(req)
      });
      if (result === "not_found") return res.status(404).json({ error: "Not found" });
      if (result === "forbidden") {
        return res.status(403).json({ error: "Only the person who added this part number or an admin can remove it" });
      }
      res.json({ deleted: true });
    } catch (error) {
      console.error("[parts] delete failed:", error);
      res.status(500).json({ error: error?.message || "Delete failed" });
    }
  });
  app2.get("/api/excel-info", requireImageflow, (req, res) => {
    try {
      const fileName = getCurrentFileName();
      res.json({ fileName });
    } catch (error) {
      console.error("Error getting Excel info:", error);
      res.status(500).json({ error: "Failed to get Excel info" });
    }
  });
  app2.post("/api/check-excel-updates", requireImageflow, async (req, res) => {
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
          error: reloadResult.error
        });
      }
      res.json({
        success: true,
        message: "Excel data updated successfully from SFTP",
        fileName: syncResult.fileName,
        fileDate: syncResult.fileDate,
        originalFileName: syncResult.originalFileName,
        currentFile: reloadResult.fileName,
        source: "SFTP"
      });
    } catch (error) {
      console.error("Error checking for Excel updates:", error);
      res.status(500).json({
        success: false,
        error: "Failed to check for Excel updates",
        message: error.message || String(error)
      });
    }
  });
  app2.post(
    "/api/admin/excel-import",
    requireImageflow,
    acceptExcelFile,
    async (req, res) => {
      if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
      try {
        await handleExcelImport(req, res);
      } catch (error) {
        console.error("[excel-import] request failed:", error);
        res.status(500).json({ error: "Import failed", message: error?.message || String(error) });
      }
    }
  );
  app2.get("/api/admin/excel-import/history", requireImageflow, async (req, res) => {
    if (!isImageflowAdmin(req)) return res.status(403).json({ error: "Admin only" });
    if (!isDatabaseConfigured()) return res.json({ items: [], databaseConfigured: false });
    try {
      res.json({ items: await listExcelImports({ limit: 100 }), databaseConfigured: true });
    } catch (error) {
      console.error("[excel-import] history failed:", error);
      res.status(500).json({ error: "History lookup failed", message: error?.message || String(error) });
    }
  });
  const httpServer2 = createServer(app2);
  return httpServer2;
}

// server/health.ts
function unavailable(checks, missing, error) {
  return {
    status: "unavailable",
    checks,
    missing,
    error: redactConnectionSecrets(error)
  };
}
async function evaluateReadiness(probe) {
  const configured = probe?.configured ?? isDatabaseConfigured();
  if (!configured) {
    return unavailable(
      { database: "fail", objects: "skipped", session: "not_used" },
      [],
      "DATABASE_URL is not set"
    );
  }
  const select1 = probe?.select1 ?? (async () => {
    await getPool().query("SELECT 1");
  });
  try {
    await select1();
  } catch (err) {
    return unavailable(
      { database: "fail", objects: "skipped", session: "not_used" },
      [],
      err instanceof Error ? err.message : String(err)
    );
  }
  const missingObjects = probe?.missingObjects ?? (async () => {
    const client = await getPool().connect();
    try {
      return await findMissingObjects(client, REQUIRED_OBJECTS);
    } finally {
      client.release();
    }
  });
  try {
    const missing = await missingObjects();
    if (missing.length) {
      return unavailable(
        { database: "ok", objects: "fail", session: "not_used" },
        missing,
        `Missing required database objects: ${missing.join(", ")}`
      );
    }
  } catch (err) {
    return unavailable(
      { database: "ok", objects: "fail", session: "not_used" },
      [],
      err instanceof Error ? err.message : String(err)
    );
  }
  return { status: "ok", checks: { database: "ok", objects: "ok", session: "not_used" }, missing: [] };
}
function registerHealthRoutes(app2) {
  app2.get("/health/live", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  app2.get("/health/ready", async (_req, res) => {
    try {
      const body = await evaluateReadiness();
      res.status(body.status === "ok" ? 200 : 503).json(body);
    } catch (err) {
      res.status(503).json(
        unavailable(
          { database: "fail", objects: "skipped", session: "not_used" },
          [],
          err instanceof Error ? err.message : String(err)
        )
      );
    }
  });
}

// server/shutdown.ts
function resolveShutdownTimeoutMs(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1e3) return 15e3;
  return Math.floor(n);
}
async function gracefulShutdown(options) {
  const log2 = options.log ?? ((line) => console.log(line));
  const exit = options.exit ?? ((code) => process.exit(code));
  log2(`[shutdown] ${options.signal} received`);
  let finished = false;
  let timer;
  let finish = () => {
  };
  const done = new Promise((resolve2) => {
    finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      exit(code);
      resolve2();
    };
  });
  timer = setTimeout(() => {
    log2(`[shutdown] timed out after ${options.timeoutMs}ms`);
    finish(1);
  }, options.timeoutMs);
  void (async () => {
    try {
      await options.stopScheduling();
      let serverError;
      try {
        await options.closeServer();
      } catch (err) {
        serverError = err;
      }
      await options.closePools();
      if (serverError) throw serverError;
      log2("[shutdown] complete");
      finish(0);
    } catch (err) {
      log2(
        `[shutdown] failed ${redactConnectionSecrets(err instanceof Error ? err.message : String(err))}`
      );
      finish(1);
    }
  })();
  await done;
}

// server/scheduler.ts
import cron2 from "node-cron";
var EXCEL_SFTP_LOCK = 874203201;
async function runExcelUpdate(label) {
  console.log(`[Scheduler] ${label}`);
  try {
    const syncResult = await checkForNewExcelFile();
    if (!syncResult.success) {
      console.log(`[Scheduler] No new Excel file found: ${syncResult.message}`);
      return;
    }
    console.log(`[Scheduler] New Excel file found: ${syncResult.originalFileName}`);
    const reloadResult = await reloadExcelData();
    if (!reloadResult.success) {
      console.error(`[Scheduler] Failed to reload Excel data: ${reloadResult.error}`);
      return;
    }
    console.log(`[Scheduler] \u2713 Excel data successfully updated from ${syncResult.originalFileName}`);
    console.log(`[Scheduler] \u2713 Current file: ${reloadResult.fileName}`);
  } catch (error) {
    console.error("[Scheduler] Error during scheduled Excel update:", error.message);
  }
}
function initializeScheduler() {
  if (!isJobEnabled("ENABLE_EXCEL_SFTP_CRON")) {
    console.log("[cron] excelSftp disabled");
    return;
  }
  if (!isExcelSyncAvailable()) {
    console.warn(
      "[Scheduler] Excel SFTP sync disabled \u2014 set SFTP_HOST, SFTP_USER, and SFTP_PASSWORD. SharePoint image uploads are unaffected."
    );
    return;
  }
  console.log("[Scheduler] Initializing Excel SFTP update scheduler...");
  const cronExpression = "20 7 * * *";
  const task = cron2.schedule(cronExpression, async () => {
    const timestamp2 = (/* @__PURE__ */ new Date()).toLocaleString("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    });
    await runWithAdvisoryLock(
      "excelSftp",
      EXCEL_SFTP_LOCK,
      () => runExcelUpdate(`Running scheduled Excel SFTP update at ${timestamp2} EST/EDT`)
    );
  }, {
    timezone: "America/New_York"
  });
  trackCron(task);
  console.log("[Scheduler] \u2713 Excel SFTP scheduler initialized (daily at 7:20 AM EST/EDT)");
  const initial = setTimeout(() => {
    void runWithAdvisoryLock(
      "excelSftp",
      EXCEL_SFTP_LOCK,
      () => runExcelUpdate("Running initial Excel SFTP update check on server startup...")
    );
  }, 1e4);
  trackTimeout(initial);
}

// server/activityAudit.ts
var WRITE_METHODS = /* @__PURE__ */ new Set(["POST", "PUT", "PATCH", "DELETE"]);
var DEFAULT_SKIP = [
  /\/auth(\/|$)/i,
  /\/sso(\/|$)/i,
  /\/log(in|out)(\/|$)/i,
  /\/session(\/|$)/i,
  /\/health(\/|$)/i,
  /\/heartbeat/i,
  /\/ping(\/|$)/i,
  /\/usage-events/i,
  /\/login-events/i,
  /\/telemetry/i,
  /\/geofence/i,
  /\/metrics(\/|$)/i,
  /\/help\/ask/i,
  /\/search(\/|$)/i
];
var ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{24,})$/i;
function str(value, max = 200) {
  if (value === null || value === void 0) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}
function pick(obj, ...keys) {
  if (!obj || typeof obj !== "object") return void 0;
  const rec = obj;
  for (const key of keys) {
    if (rec[key] !== void 0 && rec[key] !== null && rec[key] !== "") return rec[key];
  }
  return void 0;
}
function defaultAuditIdentity(req) {
  const session = req.session;
  const sources = [req.user, req.auth, req.aceUser, req.ssoUser, session?.user, session?.passport, session];
  for (const src of sources) {
    const email = str(pick(src, "email", "userEmail", "mail"), 320);
    const ssoUserId = str(pick(src, "ssoUserId", "sso_user_id", "sub", "oid"), 120);
    const employeeId = str(pick(src, "employeeId", "employee_id", "employeeNumber", "technicianId"), 60);
    if (email || ssoUserId || employeeId) {
      return {
        email,
        ssoUserId,
        employeeId,
        displayName: str(pick(src, "displayName", "display_name", "name", "fullName", "technicianName"), 200)
      };
    }
  }
  return null;
}
function stripQuery(url) {
  const q = url.indexOf("?");
  return (q >= 0 ? url.slice(0, q) : url).slice(0, 300);
}
function routePattern(req) {
  const routePath = typeof req.route?.path === "string" ? req.route.path : null;
  if (routePath) return `${req.baseUrl || ""}${routePath}`.slice(0, 300) || "/";
  return stripQuery(req.originalUrl || req.url || "/").split("/").map((seg) => ID_SEGMENT.test(seg) ? ":id" : seg).join("/");
}
function singular(word) {
  if (/ies$/i.test(word)) return word.slice(0, -3) + "y";
  if (/(ses|xes|ches|shes)$/i.test(word)) return word.slice(0, -2);
  if (/s$/i.test(word) && !/ss$/i.test(word)) return word.slice(0, -1);
  return word;
}
function describeRoute(method, pattern, req) {
  const segments = pattern.split("/").filter((seg) => seg && seg !== "api");
  let recordType = null;
  let recordId = null;
  let actionSuffix = null;
  let sawParam = false;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.startsWith(":")) {
      const key = seg.slice(1).replace(/[?*+].*$/, "");
      const val = req.params?.[key];
      if (val !== void 0) recordId = str(val, 120);
      sawParam = true;
      actionSuffix = null;
    } else if (seg !== "*") {
      if (sawParam && i === segments.length - 1) actionSuffix = seg;
      else {
        recordType = singular(seg);
        if (!sawParam) recordId = null;
      }
    }
  }
  let action;
  if (actionSuffix) action = actionSuffix.replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "action";
  else if (method === "DELETE") action = "delete";
  else if (method === "POST" && !recordId) action = "create";
  else if (method === "POST") action = "action";
  else action = "update";
  return { recordType, recordId, action };
}
function refererPath(req) {
  const referer = req.headers.referer;
  if (typeof referer !== "string") return null;
  try {
    const u = new URL(referer);
    return (u.pathname + u.hash).slice(0, 300);
  } catch {
    return null;
  }
}
function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  if (raw && raw.trim()) return raw.split(",")[0].trim();
  return req.ip?.trim() || null;
}
function platformIngestConfigured() {
  return Boolean(
    process.env.PLATFORM_INGEST_URL?.trim() && (process.env.PLATFORM_AUDIT_INGEST_SECRET?.trim() || process.env.PLATFORM_INGEST_SECRET?.trim())
  );
}
function httpSink() {
  if (!isIntegrationEnabled("ENABLE_PLATFORM_INGEST", platformIngestConfigured())) return null;
  const base = process.env.PLATFORM_INGEST_URL?.trim();
  const secret = process.env.PLATFORM_AUDIT_INGEST_SECRET?.trim();
  if (!base || !secret) return null;
  const url = `${base.replace(/\/$/, "")}/api/platform/usage-events`;
  return (events) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Platform-Audit-Secret": secret },
    body: JSON.stringify({ events })
  });
}
function createBatcher(sink) {
  let queue = [];
  let timer = null;
  const flush = () => {
    timer = null;
    if (!sink || queue.length === 0) return;
    while (queue.length) {
      const batch = queue.splice(0, 50);
      void Promise.resolve().then(() => sink(batch)).catch(() => {
      });
    }
  };
  return (ev) => {
    if (queue.length > 500) return;
    queue.push(ev);
    if (queue.length >= 50) flush();
    else if (!timer) timer = setTimeout(flush, 2e3);
  };
}
function createActivityAudit(options) {
  const sink = options.sink ?? httpSink();
  const getIdentity = options.getIdentity ?? defaultAuditIdentity;
  const enqueue = createBatcher(sink);
  return function activityAudit(rawReq, rawRes, next) {
    const req = rawReq;
    const res = rawRes;
    if (!sink || !WRITE_METHODS.has(String(req.method).toUpperCase())) return next();
    const rawPath = stripQuery(req.originalUrl || req.url || "");
    if (DEFAULT_SKIP.some((re) => re.test(rawPath))) return next();
    let responseRecord = null;
    if (typeof res.json === "function") {
      const original = res.json.bind(res);
      res.json = (body) => {
        try {
          const data = pick(body, "data");
          const target = data && typeof data === "object" && !Array.isArray(data) ? data : body;
          if (target && typeof target === "object" && !Array.isArray(target)) {
            responseRecord = {
              id: pick(target, "id", "uuid"),
              label: str(pick(target, "name", "title", "label", "displayName", "partNumber", "part_number"), 120)
            };
          }
        } catch {
        }
        return original(body);
      };
    }
    res.on("finish", () => {
      try {
        if (res.statusCode >= 400) return;
        const method = String(req.method).toUpperCase();
        const apiPath = routePattern(req);
        if (options.skip?.(req, apiPath)) return;
        const identity = getIdentity(req);
        if (!identity || !(identity.email || identity.ssoUserId || identity.employeeId)) return;
        const described = describeRoute(method, apiPath, req);
        const explicit = res.locals?.auditRecord ?? null;
        const recordType = str(explicit?.type, 80) ?? described.recordType;
        const recordId = str(explicit?.id, 120) ?? described.recordId ?? str(responseRecord?.id, 120);
        const recordLabel = str(explicit?.label, 120) ?? str(responseRecord?.label, 120);
        const featureKey = `${(recordType || "record").toLowerCase()}.${described.action}`.slice(0, 120);
        enqueue({
          appSlug: options.resolveAppSlug?.(req) || options.appSlug,
          eventType: "record_change",
          featureKey,
          featureLabel: null,
          httpMethod: method,
          httpStatus: res.statusCode,
          apiPath,
          path: refererPath(req),
          email: str(identity.email, 320),
          displayName: str(identity.displayName, 200),
          ssoUserId: str(identity.ssoUserId, 120),
          employeeId: str(identity.employeeId, 60),
          ipAddress: clientIp(req),
          userAgent: str(req.headers["user-agent"], 500),
          metadata: { recordType, recordId, recordLabel }
        });
      } catch {
      }
    });
    next();
  };
}
var RELAY_EVENT_TYPES = /* @__PURE__ */ new Set(["page_view", "feature", "api_error"]);
function createUsageRelay(options) {
  const sink = options.sink ?? httpSink();
  const getIdentity = options.getIdentity ?? defaultAuditIdentity;
  const enqueue = createBatcher(sink);
  const allowed = /* @__PURE__ */ new Set([options.appSlug, ...options.allowedAppSlugs ?? []]);
  return function usageRelay(rawReq, rawRes) {
    const req = rawReq;
    const res = rawRes;
    try {
      const identity = sink ? getIdentity(req) : null;
      if (identity && (identity.email || identity.ssoUserId || identity.employeeId)) {
        const events = pick(req.body, "events");
        const list = Array.isArray(events) ? events.slice(0, 50) : [];
        for (const raw of list) {
          if (!raw || typeof raw !== "object") continue;
          const ev = raw;
          const eventType = String(ev.eventType ?? "");
          if (!RELAY_EVENT_TYPES.has(eventType)) continue;
          const slug = str(ev.appSlug, 60)?.toLowerCase();
          const status = Number(ev.httpStatus);
          const metadata = ev.metadata && typeof ev.metadata === "object" && !Array.isArray(ev.metadata) && JSON.stringify(ev.metadata).length <= 2e3 ? ev.metadata : {};
          enqueue({
            appSlug: slug && allowed.has(slug) ? slug : options.appSlug,
            eventType,
            sessionId: str(ev.sessionId, 80),
            path: str(ev.path, 500),
            featureKey: str(ev.featureKey, 120),
            featureLabel: str(ev.featureLabel, 200),
            httpMethod: str(ev.httpMethod, 16),
            httpStatus: ev.httpStatus != null && Number.isFinite(status) ? status : null,
            apiPath: str(ev.apiPath, 500),
            email: str(identity.email, 320),
            displayName: str(identity.displayName, 200),
            ssoUserId: str(identity.ssoUserId, 120),
            employeeId: str(identity.employeeId, 60),
            ipAddress: clientIp(req),
            userAgent: str(req.headers["user-agent"], 500),
            metadata
          });
        }
      }
    } catch {
    }
    res.status(204).end();
  };
}

// server/uploadMonitor.ts
var CHECK_EVERY_MS = 6e4;
var REALERT_AFTER_MS = 30 * 60 * 1e3;
var STUCK_AFTER_SEC = 5 * 60;
var CHECKIN_STUCK_AFTER_SEC = 15 * 60;
var DB_FAILURES_BEFORE_ALERT = 3;
var started2 = false;
var snapshot = null;
var dbFailures = 0;
var lastDbError = "";
var lastAlertAt = /* @__PURE__ */ new Map();
function getUploadQueueSnapshot() {
  return snapshot;
}
function webhookUrl() {
  return process.env.IMAGEFLOW_ALERT_WEBHOOK?.trim() || null;
}
function appLabel() {
  const url = process.env.APP_URL?.trim() || "ImageFlow";
  return url.replace(/^https?:\/\//, "");
}
function minutes(sec) {
  if (sec === null) return "?";
  return sec < 120 ? `${sec}s` : `${Math.round(sec / 60)} min`;
}
function alertsEnabled() {
  const flag = process.env.ENABLE_UPLOAD_ALERTS?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return isIntegrationEnabled("ENABLE_UPLOAD_ALERTS", Boolean(webhookUrl()));
}
async function postToTeams(title, lines, tone) {
  const url = webhookUrl();
  if (!url || !alertsEnabled()) return;
  const text2 = `**${title}**

${lines.join("\n\n")}`;
  const payload = {
    type: "message",
    text: text2,
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            { type: "TextBlock", text: title, weight: "Bolder", size: "Medium", color: tone, wrap: true },
            ...lines.map((line) => ({ type: "TextBlock", text: line, wrap: true, spacing: "Small" }))
          ]
        }
      }
    ]
  };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1e4)
    });
    if (!res.ok) console.warn(`[upload-monitor] Teams webhook returned ${res.status}`);
  } catch (err) {
    console.warn("[upload-monitor] Teams webhook failed:", err?.message || err);
  }
}
async function evaluate(key, active2, title, lines) {
  const last = lastAlertAt.get(key);
  if (active2) {
    if (last && Date.now() - last < REALERT_AFTER_MS) return;
    lastAlertAt.set(key, Date.now());
    console.warn(`[upload-monitor] ALERT ${key}: ${lines.join(" | ")}`);
    await postToTeams(`ImageFlow: ${title}`, [...lines, `Server: ${appLabel()}`], "attention");
    return;
  }
  if (last) {
    lastAlertAt.delete(key);
    console.log(`[upload-monitor] resolved ${key}`);
    await postToTeams(`ImageFlow resolved: ${title}`, [`Back to normal on ${appLabel()}.`], "good");
  }
}
async function check() {
  let health;
  try {
    health = await getUploadQueueHealth();
    dbFailures = 0;
  } catch (err) {
    dbFailures++;
    lastDbError = (err?.message || String(err)).slice(0, 300);
    await evaluate("monitor", dbFailures >= DB_FAILURES_BEFORE_ALERT, "upload queue database unreachable", [
      `The upload queue could not be read ${dbFailures} times in a row. New photos cannot be accepted.`,
      `Error: ${lastDbError}`
    ]);
    return;
  }
  await evaluate("monitor", false, "upload queue database unreachable", []);
  snapshot = { ...health, checkedAt: (/* @__PURE__ */ new Date()).toISOString() };
  const worker = getUploadWorkerStatus();
  await evaluate(
    "blocked",
    health.blocked > 0 || worker.blocked !== null,
    "SharePoint uploads are BLOCKED",
    [
      `${health.blocked} photo(s) are waiting because ImageFlow cannot write to SharePoint (configuration or permission problem).`,
      `Photos are safe on the server and upload automatically once access works again.`,
      `Error: ${(worker.blocked?.reason || health.latestBlockedError || "unknown").slice(0, 300)}`
    ]
  );
  await evaluate(
    "stuck",
    health.oldestPendingSec !== null && health.oldestPendingSec > STUCK_AFTER_SEC,
    "photos are waiting too long",
    [
      `${health.pending + health.blocked} photo(s) not yet in SharePoint; oldest has waited ${minutes(health.oldestPendingSec)}.`,
      `Expected: under 1 minute.`
    ]
  );
  await evaluate(
    "checkin",
    health.oldestCheckinPendingSec !== null && health.oldestCheckinPendingSec > CHECKIN_STUCK_AFTER_SEC,
    "photos uploaded but NOT checked in",
    [
      `${health.checkinPending} photo(s) are in SharePoint but still checked out (invisible to users); oldest ${minutes(health.oldestCheckinPendingSec)}.`,
      `Error: ${(health.latestCheckinError || "unknown").slice(0, 300)}`
    ]
  );
}
function startUploadMonitor() {
  if (started2) return;
  if (!isJobEnabled("ENABLE_UPLOAD_MONITOR")) {
    console.log("[cron] uploadMonitor disabled");
    return;
  }
  if (!isDatabaseConfigured()) return;
  void startUploadMonitorLocked();
}
async function startUploadMonitorLocked() {
  if (started2) return;
  const lock = await acquireJobLock("uploadMonitor", 874203204);
  if (!lock) return;
  started2 = true;
  if (!alertsEnabled()) {
    console.warn("[upload-monitor] upload alerts disabled \u2014 queue warnings stay in the container log");
  } else if (!webhookUrl()) {
    console.warn("[upload-monitor] IMAGEFLOW_ALERT_WEBHOOK not set \u2014 alerts only go to the container log");
  }
  const timer = setInterval(() => void check(), CHECK_EVERY_MS);
  timer.unref();
  trackInterval(timer);
  const initial = setTimeout(() => void check(), 5e3);
  initial.unref();
  trackTimeout(initial);
}

// server/buildInfo.ts
import fs2 from "fs";
import path from "path";
import { fileURLToPath as fileURLToPath3 } from "url";
var cached = null;
function getBuildInfo() {
  if (cached) return cached;
  try {
    const dir = path.dirname(fileURLToPath3(import.meta.url));
    const raw = JSON.parse(fs2.readFileSync(path.join(dir, "BUILD_INFO.json"), "utf8"));
    cached = {
      sha: String(raw.gitShaShort || raw.gitSha || "unknown"),
      sourceHash: raw.sourceHash ? String(raw.sourceHash).slice(0, 12) : null,
      builtAt: raw.builtAt ? String(raw.builtAt) : null
    };
  } catch {
    cached = { sha: "dev", sourceHash: null, builtAt: null };
  }
  return cached;
}

// server/index.ts
import path2 from "path";
import fs3 from "fs";
import { fileURLToPath as fileURLToPath4 } from "url";
loadEnvFile();
function log(message, source = "express") {
  const formattedTime = (/* @__PURE__ */ new Date()).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}
var app = express();
var trustProxy = process.env.TRUST_PROXY?.trim().toLowerCase();
if (trustProxy !== "0" && trustProxy !== "false" && trustProxy !== "off" && trustProxy !== "no") {
  app.set("trust proxy", 1);
}
registerHealthRoutes(app);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.get("/health", (_req, res) => {
  const sftp = getSftpEnvStatus();
  const sp = getSharePointEnvStatus();
  const worker = getUploadWorkerStatus();
  const queue = getUploadQueueSnapshot();
  res.json({
    ok: true,
    service: "imageflow",
    build: getBuildInfo(),
    ssoEnabled: isSsoEnabled(),
    sftp: {
      configured: sftp.configured,
      hostSet: sftp.host,
      userSet: sftp.user,
      passwordSet: sftp.password,
      port: sftp.port,
      remoteDirs: sftp.remoteDirs,
      enableFlag: sftp.enableFlag
    },
    sharepoint: sp,
    uploadWorker: {
      started: worker.started,
      active: worker.active,
      concurrency: worker.concurrency,
      blocked: worker.blocked !== null,
      blockedSince: worker.blocked?.since ?? null
    },
    uploadQueue: queue ? {
      pending: queue.pending,
      oldestPendingSec: queue.oldestPendingSec,
      blocked: queue.blocked,
      checkinPending: queue.checkinPending,
      failedLast24h: queue.failedLast24h,
      checkedAt: queue.checkedAt
    } : null,
    alertsConfigured: Boolean(process.env.IMAGEFLOW_ALERT_WEBHOOK?.trim())
  });
});
registerAceSsoRoutes(app, "imageflow");
app.use((req, res, next) => {
  const start = Date.now();
  const pathName = req.path;
  let capturedJsonResponse = void 0;
  const originalResJson = res.json;
  res.json = function(bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (pathName.startsWith("/api")) {
      let logLine = `${req.method} ${pathName} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "\u2026";
      }
      log(logLine);
    }
  });
  next();
});
var ssoAuditIdentity = (req) => {
  const user = req.aceSsoUser;
  if (!user || user.id === "local-dev") return null;
  return {
    email: user.email,
    ssoUserId: user.sub || user.id,
    employeeId: user.employeeId ?? null,
    displayName: user.name
  };
};
app.use(
  createActivityAudit({
    appSlug: "imageflow",
    getIdentity: ssoAuditIdentity,
    skip: (req, apiPath) => req.imageflowAuditSkip === true || /\/retry$/i.test(apiPath) || /\/check-excel-updates$/i.test(apiPath)
  })
);
app.post(
  "/api/usage-events",
  requireAceSsoApp("imageflow"),
  createUsageRelay({ appSlug: "imageflow", getIdentity: ssoAuditIdentity })
);
var httpServer = null;
var shutdownStarted = false;
function beginShutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  void gracefulShutdown({
    signal,
    timeoutMs: resolveShutdownTimeoutMs(process.env.SHUTDOWN_TIMEOUT_MS),
    stopScheduling,
    closeServer: () => new Promise((resolve2, reject) => {
      if (!httpServer) {
        resolve2();
        return;
      }
      httpServer.close((err) => err ? reject(err) : resolve2());
    }),
    closePools: () => closeAllPools()
  });
}
process.on("SIGTERM", () => beginShutdown("SIGTERM"));
process.on("SIGINT", () => beginShutdown("SIGINT"));
(async () => {
  const server = await registerRoutes(app);
  httpServer = server;
  server.requestTimeout = 30 * 60 * 1e3;
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";
    res.status(status).json({ message });
    throw err;
  });
  if (!isSsoEnabled()) {
    console.warn("[SSO] Disabled (set ENABLE_SSO=true to require ACE login)");
  }
  if (process.env.NODE_ENV === "development") {
    if (isSsoEnabled()) {
      app.use(requireAceSsoSpa("imageflow"));
    }
    const viteModule = "./vite";
    const { setupVite } = await import(viteModule);
    await setupVite(app, server);
  } else {
    const __dirname2 = path2.dirname(fileURLToPath4(import.meta.url));
    const distPath = path2.resolve(__dirname2, "public");
    if (!fs3.existsSync(distPath)) {
      throw new Error(
        `Could not find the build directory: ${distPath}, make sure to build the client first`
      );
    }
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path2.sep}assets${path2.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        }
      })
    );
    if (isSsoEnabled()) {
      app.use(requireAceSsoSpa("imageflow"));
    }
    app.use("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
      res.setHeader("Pragma", "no-cache");
      res.sendFile(path2.resolve(distPath, "index.html"));
    });
  }
  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true
    },
    () => {
      log(`serving on port ${port}`);
      logSchemaMode();
      const sftp = getSftpEnvStatus();
      console.log(
        `[SFTP] configured=${sftp.configured} hostSet=${sftp.host} userSet=${sftp.user} passwordSet=${sftp.password} port=${sftp.port} dirs=${sftp.remoteDirs} ENABLE_EXCEL_SFTP_SYNC=${sftp.enableFlag ?? "(unset)"}`
      );
      initializeScheduler();
      startUploadWorker();
      startUploadMonitor();
      void startDriveMigrationWorker();
    }
  );
})();
