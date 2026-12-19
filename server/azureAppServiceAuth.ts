/**
 * Azure App Service authentication (Easy Auth), off unless selected.
 *
 * AUTH_MODE=legacy is the default and ignores X-MS-CLIENT-PRINCIPAL.
 * AUTH_MODE=azure-app-service trusts that header only because App Service
 * Authentication overwrites any client-supplied copy before the request
 * reaches the container. Do not set this mode on a process that is reachable
 * without that platform in front. Authorization uses group object IDs from
 * AZURE_AUTH_GROUP_IDS or AZURE_AUTH_GROUP_ID. Display names are never enough.
 */

export type AuthMode = "legacy" | "azure-app-service";

export interface AzurePrincipal {
  /** Stable Entra object id; also copied to userId for app handlers. */
  objectId: string;
  userId: string;
  /** Best available sign-in address/UPN using the existing fallback order. */
  email: string | null;
  /** The preferred_username claim only; null when Azure omits it. */
  preferredUsername: string | null;
  /** Display name claim; also copied to name for existing app handlers. */
  name: string | null;
  displayName: string | null;
  /** Easy Auth identity provider, normally aad for Entra. */
  provider: string | null;
  roles: string[];
  groups: string[];
  authType: string | null;
}

export type AzureAuthResult =
  | { ok: true; principal: AzurePrincipal }
  | { ok: false; status: 401 | 403; error: "malformed_principal" | "group_not_configured" | "group_not_authorized" };

const OBJECT_ID_TYPES = [
  "http://schemas.microsoft.com/identity/claims/objectidentifier",
  "oid",
];

const EMAIL_TYPES = [
  "preferred_username",
  "email",
  "upn",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn",
];

const NAME_TYPES = [
  "name",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name",
];

const GROUP_TYPES = [
  "groups",
  "http://schemas.microsoft.com/ws/2008/06/identity/claims/groups",
];

const ROLE_TYPES = [
  "roles",
  "role",
  "http://schemas.microsoft.com/ws/2008/06/identity/claims/role",
];

const PREFERRED_USERNAME_TYPES = ["preferred_username"];

export function resolveAuthMode(env: NodeJS.ProcessEnv = process.env): AuthMode {
  const raw = (env.AUTH_MODE ?? "legacy").trim().toLowerCase();
  if (raw === "" || raw === "legacy" || raw === "portainer") return "legacy";
  if (raw === "azure-app-service" || raw === "azure") return "azure-app-service";
  throw new Error('AUTH_MODE must be "legacy" or "azure-app-service"');
}

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GROUP_OBJECT_ID_PATTERN = GUID_PATTERN;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function configuredGroupIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = [env.AZURE_AUTH_GROUP_IDS, env.AZURE_AUTH_GROUP_ID].filter(Boolean).join(",");
  const ids = raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => GROUP_OBJECT_ID_PATTERN.test(part));
  return Array.from(new Set(ids));
}

export function encodeClientPrincipal(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

export function readPrincipalHeader(headers: NodeJS.Dict<string | string[] | undefined> | undefined): string | undefined {
  if (!headers) return undefined;
  const raw = headers["x-ms-client-principal"];
  if (Array.isArray(raw)) return raw[0];
  return raw;
}

/** Only platform probes are anonymous in Azure mode. Legacy health aliases are not. */
export function isAnonymousHealthPath(path: string | undefined): boolean {
  return path === "/health/live" || path === "/health/ready";
}

function decodePrincipalJson(header: string): unknown | null {
  const trimmed = header.trim();
  if (!trimmed || trimmed.length > 100_000 || !BASE64_PATTERN.test(trimmed)) return null;
  let json: string;
  try {
    json = Buffer.from(trimmed, "base64").toString("utf8");
  } catch {
    return null;
  }
  if (!json.trim().startsWith("{")) return null;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function claimList(payload: unknown): Array<{ typ: string; val: unknown }> {
  if (!payload || typeof payload !== "object") return [];
  const claims = (payload as { claims?: unknown }).claims;
  if (!Array.isArray(claims)) return [];
  return claims.filter((claim): claim is { typ: string; val: unknown } => {
    return !!claim && typeof claim === "object" && typeof (claim as { typ?: unknown }).typ === "string";
  });
}

function firstClaim(claims: Array<{ typ: string; val: unknown }>, types: string[]): string | null {
  const wanted = new Set(types.map((type) => type.toLowerCase()));
  for (const claim of claims) {
    if (!wanted.has(claim.typ.toLowerCase())) continue;
    if (typeof claim.val === "string" && claim.val.trim()) return claim.val.trim();
  }
  return null;
}

function multiValueClaims(claims: Array<{ typ: string; val: unknown }>, types: string[], splitValues = true): string[] {
  const wanted = new Set(types.map((type) => type.toLowerCase()));
  const valuesOut: string[] = [];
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

function groupClaims(claims: Array<{ typ: string; val: unknown }>): string[] {
  return multiValueClaims(claims, GROUP_TYPES);
}

function roleClaims(claims: Array<{ typ: string; val: unknown }>): string[] {
  return multiValueClaims(claims, ROLE_TYPES, false);
}

export function principalFromPayload(payload: unknown): AzurePrincipal | null {
  const claims = claimList(payload);
  const objectId = firstClaim(claims, OBJECT_ID_TYPES);
  if (!objectId || !GUID_PATTERN.test(objectId)) return null;
  const authType = payload && typeof payload === "object" && typeof (payload as { auth_typ?: unknown }).auth_typ === "string"
    ? (payload as { auth_typ: string }).auth_typ
    : null;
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
    authType,
  };
}

/** Authorize one request. Does not log the header or the claims. */
export function authorizeAzurePrincipal(
  header: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): AzureAuthResult {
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
