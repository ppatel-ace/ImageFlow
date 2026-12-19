/**
 * ACE SSO for ImageFlow — HS256 JWT via Node crypto (no jsonwebtoken/jose).
 * Cookie parse/set without cookie-parser (Express res.cookie + manual Cookie header).
 */
import { createHmac, timingSafeEqual } from "crypto";
import type { Request, Response, NextFunction, Express } from "express";
import { isSsoEnabled } from "./env";
import {
  authorizeAzurePrincipal,
  isAnonymousHealthPath,
  readPrincipalHeader,
  resolveAuthMode,
  type AzurePrincipal,
} from "./azureAppServiceAuth";

export type AceAppSlug = "imageflow";

export interface AceSsoJwtPayload {
  sub: string;
  email: string;
  name: string;
  employeeId?: string;
  groups?: string[];
  /** Entra app roles — populated only in azure-app-service mode. */
  roles?: string[];
  apps?: string[];
  iat?: number;
  exp?: number;
}

export const SSO_COOKIE = "ace_sso";
export const SSO_JWT_EXPIRY_SECONDS = 8 * 60 * 60;
export const SSO_REFRESH_THRESHOLD_SECONDS = 2 * 60 * 60;

export type AceAuthRequest = Request & {
  aceSsoUser?: AceSsoJwtPayload & { id: string };
};

function base64urlEncode(input: Buffer | string): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64urlDecode(input: string): Buffer {
  const pad = (4 - (input.length % 4)) % 4;
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  return Buffer.from(b64, "base64");
}

function signHs256Jwt(
  payload: Record<string, unknown>,
  secret: string,
  expiresInSeconds: number,
): string {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSeconds };
  const h = base64urlEncode(JSON.stringify(header));
  const p = base64urlEncode(JSON.stringify(body));
  const data = `${h}.${p}`;
  const sig = createHmac("sha256", secret).update(data).digest();
  return `${data}.${base64urlEncode(sig)}`;
}

function verifyHs256Jwt(token: string, secret: string): AceSsoJwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const data = `${h}.${p}`;
  const expected = createHmac("sha256", secret).update(data).digest();
  let actual: Buffer;
  try {
    actual = base64urlDecode(s);
  } catch {
    return null;
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64urlDecode(p).toString("utf8")) as AceSsoJwtPayload;
    if (typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (!payload.sub || !payload.email) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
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

function cookieDomainOptions(): { domain?: string } {
  const domain = process.env.APP_DOMAIN;
  const isLocal = !domain || domain === "localhost" || domain === "127.0.0.1";
  return isLocal ? {} : { domain: `.${domain}` };
}

// COOKIE_SECURE=false is for plain-HTTP staging (e.g. http://192.2.150.2:6095) only;
// browsers drop Secure cookies over HTTP, which loops the SSO redirect.
function useSecureCookies(): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  return process.env.NODE_ENV === "production";
}

function setAceSsoCookie(res: Response, token: string): void {
  res.cookie(SSO_COOKIE, token, {
    httpOnly: true,
    secure: useSecureCookies(),
    sameSite: "lax",
    path: "/",
    // Persist across browser reloads for the JWT lifetime (session cookies can
    // be dropped by some browsers / IT policies and look like a logout).
    maxAge: SSO_JWT_EXPIRY_SECONDS * 1000,
    ...cookieDomainOptions(),
  });
}

export function clearAceSsoCookie(res: Response): void {
  res.cookie(SSO_COOKIE, "", {
    httpOnly: true,
    secure: useSecureCookies(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    ...cookieDomainOptions(),
  });
}

export function verifyAceSsoToken(token: string): AceSsoJwtPayload | null {
  const secret = process.env.SSO_JWT_SECRET;
  if (!secret || !token) return null;
  return verifyHs256Jwt(token, secret);
}

export function hasAppAccess(
  payload: Pick<AceSsoJwtPayload, "groups" | "apps"> | null | undefined,
  app: AceAppSlug,
): boolean {
  if (!payload) return false;
  return payload.apps?.includes(app) ?? false;
}

/**
 * ImageFlow admins. Legacy SSO sends group *names* ("admin" substring);
 * Azure Easy Auth sends Entra group *object IDs* — matched against
 * IMAGEFLOW_ADMIN_GROUP_IDS — and app roles in the roles claim.
 * IMAGEFLOW_ADMIN_EMAILS works in every mode.
 */
export function isImageflowAdminUser(
  user: (AceSsoJwtPayload & { id?: string }) | null | undefined,
): boolean {
  if (!user) return false;
  if (user.id === "local-dev" || user.sub === "local-dev") return true;
  const emails = (process.env.IMAGEFLOW_ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (user.email && emails.includes(user.email.toLowerCase())) return true;
  const groupIds = (process.env.IMAGEFLOW_ADMIN_GROUP_IDS || "")
    .split(/[,\s]+/)
    .map((e) => e.trim())
    .filter(Boolean);
  if (
    groupIds.length &&
    (user.groups || []).some((g) => groupIds.includes(g))
  ) {
    return true;
  }
  return [...(user.groups || []), ...(user.roles || [])].some((g) => /admin/i.test(g));
}

function refreshSsoTokenIfNeeded(
  token: string,
  payload: AceSsoJwtPayload,
  res: Response,
): void {
  try {
    const secret = process.env.SSO_JWT_SECRET;
    if (!secret) return;
    if (
      typeof payload.exp === "number" &&
      payload.exp - Math.floor(Date.now() / 1000) >= SSO_REFRESH_THRESHOLD_SECONDS
    ) {
      return;
    }
    const newToken = signHs256Jwt(
      {
        sub: payload.sub,
        email: payload.email,
        name: payload.name,
        employeeId: payload.employeeId,
        groups: payload.groups,
        apps: payload.apps,
      },
      secret,
      SSO_JWT_EXPIRY_SECONDS,
    );
    setAceSsoCookie(res, newToken);
  } catch {
    /* ignore */
  }
}

export function buildSsoLoginUrl(req: Request, nextPath = "/"): string | null {
  const ssoBase = process.env.SSO_LOGIN_URL;
  if (!ssoBase) return null;
  // APP_URL must be the public origin (https://image.aceelectronics.com) so SSO redirect_uri matches NPM/DNS.
  const appUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
  const callback = `${appUrl}/api/auth/sso/callback`;
  const withNext =
    nextPath && nextPath !== "/"
      ? `${callback}?next=${encodeURIComponent(nextPath)}`
      : callback;
  return `${ssoBase}?redirect_uri=${encodeURIComponent(withNext)}`;
}

export function tryAceSsoFromRequest(
  req: AceAuthRequest,
  res: Response,
): AceSsoJwtPayload | null {
  const cookies = parseCookies(req);
  const token = cookies[SSO_COOKIE];
  if (!token) return null;
  const payload = verifyAceSsoToken(token);
  if (!payload) return null;
  req.aceSsoUser = { ...payload, id: payload.sub };
  refreshSsoTokenIfNeeded(token, payload, res);
  return payload;
}

export function syntheticLocalUserAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.NODE_ENV || "").trim().toLowerCase() === "production") return false;
  const raw = env.ENABLE_LOCAL_DEV_USER?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

function applyAzurePrincipal(req: AceAuthRequest, principal: AzurePrincipal, app: AceAppSlug): void {
  req.aceSsoUser = {
    id: principal.objectId,
    sub: principal.objectId,
    email: principal.email || "",
    name: principal.name || "",
    groups: principal.groups,
    roles: principal.roles,
    apps: [app],
  };
}

export function requireAceSsoApp(app: AceAppSlug) {
  return (req: AceAuthRequest, res: Response, next: NextFunction): void => {
    let mode: ReturnType<typeof resolveAuthMode>;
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
      applyAzurePrincipal(req, result.principal, app);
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
        apps: [app],
      };
      return next();
    }

    const payload = tryAceSsoFromRequest(req, res);
    if (!payload) {
      const loginUrl = buildSsoLoginUrl(req);
      if (loginUrl) {
        res.status(401).json({
          error: "Unauthorized",
          ssoLoginUrl: loginUrl,
        });
        return;
      }
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!hasAppAccess(payload, app)) {
      res.status(403).json({
        error: "Forbidden",
        message: "You do not have access to this application.",
      });
      return;
    }
    next();
  };
}

/**
 * Paths that must never redirect to SSO (browser cannot follow SSO HTML
 * for script/style fetches — results in CORS / net::ERR_FAILED).
 * Security: hash-named bundles leak no secrets; APIs stay behind requireAceSsoApp.
 */
const STATIC_ASSET_PREFIXES = [
  "/assets/",
  "/src/", // Vite dev
  "/@vite/",
  "/@fs/",
  "/@id/",
  "/@react-refresh",
  "/node_modules/",
];

const STATIC_ASSET_EXTENSIONS = /\.(js|mjs|cjs|css|map|ico|png|jpe?g|gif|svg|webp|woff2?|ttf|eot|txt|webmanifest)$/i;

function isPublicStaticPath(pathname: string): boolean {
  if (STATIC_ASSET_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (STATIC_ASSET_EXTENSIONS.test(pathname)) return true;
  return false;
}

/**
 * SPA gate: refresh SSO cookie when present; if SSO is enabled and there is
 * no session, hard-redirect to the central ACE SSO login (one login page).
 * Static assets are public so CSS/JS can load before/without a session.
 * API routes remain gated via requireAceSsoApp.
 */
export function requireAceSsoSpa(app: AceAppSlug) {
  return (req: AceAuthRequest, res: Response, next: NextFunction): void => {
    if (req.path.startsWith("/api/")) return next();

    let mode: ReturnType<typeof resolveAuthMode> = "legacy";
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
      applyAzurePrincipal(req, result.principal, app);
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
    if (payload && hasAppAccess(payload, app)) {
      return next();
    }

    const loginUrl = buildSsoLoginUrl(req, req.path || "/");
    if (loginUrl) {
      // Never let browsers / proxies cache SSO redirects (they previously
      // poisoned /assets/* URLs and produced CORS failures after the fix).
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, private",
      );
      res.setHeader("Pragma", "no-cache");
      return res.redirect(302, loginUrl);
    }
    return next();
  };
}

function safeSpaNextPath(nextPath: string | undefined): string {
  if (!nextPath || !nextPath.startsWith("/") || nextPath.startsWith("//")) return "/";
  // Avoid landing on a bundle URL after login (e.g. stale redirect_uri from SSO).
  if (isPublicStaticPath(nextPath)) return "/";
  return nextPath;
}

export function registerAceSsoRoutes(app: Express, appSlug: AceAppSlug = "imageflow"): void {
  app.get("/api/auth/sso/callback", (req, res) => {
    try {
      if (resolveAuthMode() === "azure-app-service") {
        const result = authorizeAzurePrincipal(readPrincipalHeader(req.headers));
        if (!result.ok) return res.status(result.status).json({ error: result.error });
      }
    } catch {
      return res.status(500).json({ error: "Invalid AUTH_MODE" });
    }
    const rawToken = req.query.ace_token as string | undefined;
    const safeNext = safeSpaNextPath(req.query.next as string | undefined);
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

  app.get("/api/auth/sso/session", (req: AceAuthRequest, res) => {
    let mode: ReturnType<typeof resolveAuthMode> = "legacy";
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
          isAdmin: isImageflowAdminUser(req.aceSsoUser),
        },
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
          isAdmin: true,
        },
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
          isAdmin: isImageflowAdminUser(payload),
        },
      });
    }
    const loginUrl = buildSsoLoginUrl(req, "/");
    if (loginUrl) {
      return res.json({
        authenticated: false,
        ssoEnabled: true,
        ssoLoginUrl: loginUrl,
      });
    }
    res.json({ authenticated: false, ssoEnabled: true });
  });

  const azureLogoutAllowed = (req: Request, res: Response): boolean => {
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

  app.post("/api/auth/sso/logout", (req, res) => {
    if (!azureLogoutAllowed(req, res)) return;
    clearAceSsoCookie(res);
    res.json({ ok: true });
  });

  app.get("/api/auth/sso/logout", (req, res) => {
    if (!azureLogoutAllowed(req, res)) return;
    clearAceSsoCookie(res);
    // Easy Auth clears its own session at /.auth/logout; SSO_LOGIN_URL would
    // bounce the user back to a login provider this deployment does not use.
    try {
      if (resolveAuthMode() === "azure-app-service") {
        return res.redirect("/.auth/logout?post_logout_redirect_uri=/");
      }
    } catch {
      /* fall through to the legacy redirect */
    }
    const ssoBase = process.env.SSO_LOGIN_URL;
    if (ssoBase) return res.redirect(ssoBase);
    res.redirect("/");
  });
}
