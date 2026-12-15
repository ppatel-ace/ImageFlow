/**
 * Shared PostgreSQL settings for every Pool in this process.
 *
 * node-postgres 8.x calls a password function once per new Client, then stores
 * the string on that Client only. pg.Pool builds each Client from the original
 * options, so the function runs again for every new connection. The function
 * has to be a Pool field. Passing only a connection URI lets node-postgres
 * overwrite it with the URI password.
 *
 * This application already connects with DATABASE_URL. JOBTRACK_DATABASE_URL
 * and PRODUCTION_DATABASE_URL are not read here.
 */
import fs from "fs";
import pg from "pg";

export type DbAuthMode = "password" | "azure-identity";
export type PgSslMode = "disable" | "require" | "verify-ca" | "verify-full";

export type PgPoolOverrides = {
  connectionString?: string;
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
  maxLifetimeSeconds?: number;
};

const SSL_MODES: readonly PgSslMode[] = ["disable", "require", "verify-ca", "verify-full"];

const trackedPools = new Set<pg.Pool>();

let tokenCache: { token: string; expiresOn: number; scope: string } | null = null;
let credentialKey: string | null = null;
let credentialPromise: Promise<{
  getToken: (scope: string) => Promise<{ token: string; expiresOnTimestamp: number } | null>;
}> | null = null;

export function resetPgAuthState(): void {
  tokenCache = null;
  credentialKey = null;
  credentialPromise = null;
}

export function resetTrackedPoolsForTests(): void {
  trackedPools.clear();
}

function trimEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value || undefined;
}

/** DATABASE_URL is the only URL this process reads. */
export function resolveDatabaseUrlSource(env: NodeJS.ProcessEnv = process.env): string | null {
  if (trimEnv(env, "DATABASE_URL")) return "DATABASE_URL";
  return null;
}

export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = trimEnv(env, "DATABASE_URL");
  if (!url) {
    throw new Error("DATABASE_URL must be set");
  }
  return url;
}

export function resolveDbAuthMode(env: NodeJS.ProcessEnv = process.env): DbAuthMode {
  const raw = (env.DB_AUTH_MODE || "password").trim().toLowerCase();
  if (raw === "password" || raw === "") return "password";
  if (raw === "azure-identity") return "azure-identity";
  throw new Error('DB_AUTH_MODE must be "password" or "azure-identity"');
}

export type ParsedPostgresUrl = {
  host: string;
  port: number;
  database: string;
  user?: string;
  password?: string;
  sslMode?: PgSslMode;
};

export function parsePostgresUrl(connectionString: string): ParsedPostgresUrl {
  let url: URL;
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
  const sslMode = (SSL_MODES as readonly string[]).includes(sslRaw) ? (sslRaw as PgSslMode) : undefined;
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    database,
    user: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    sslMode,
  };
}

/** Azure Database for PostgreSQL. Other hosts keep the previous no-TLS default. */
export function isAzureDatabaseHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/\.$/, "");
  return (
    normalized.endsWith(".postgres.database.usgovcloudapi.net") ||
    normalized.endsWith(".postgres.database.windows.net")
  );
}

export function resolvePgSslMode(env: NodeJS.ProcessEnv, connectionString: string): PgSslMode {
  const explicit = (env.PGSSLMODE || "").trim().toLowerCase();
  if (explicit) {
    if (!(SSL_MODES as readonly string[]).includes(explicit)) {
      throw new Error(
        `Unsupported PGSSLMODE "${explicit}". Expected disable, require, verify-ca, or verify-full.`,
      );
    }
    return explicit as PgSslMode;
  }
  const parsed = parsePostgresUrl(connectionString);
  if (parsed.sslMode) return parsed.sslMode;
  // The live apps connect to Synology/LAN Postgres with no sslmode. Forcing
  // verify-full there rejects the handshake and login cannot read the database.
  if ((env.NODE_ENV || "").trim() === "production" && isAzureDatabaseHost(parsed.host)) {
    return "verify-full";
  }
  return "disable";
}

export function buildSslConfig(
  mode: PgSslMode,
  host: string,
  env: NodeJS.ProcessEnv = process.env,
): false | pg.ConnectionConfig["ssl"] {
  if (mode === "disable") {
    if ((env.NODE_ENV || "").trim() === "production" && (env.PGSSLMODE || "").trim().toLowerCase() === "disable") {
      console.warn("[DB] PGSSLMODE=disable is explicit. TLS is off and certificates are not validated.");
    }
    return false;
  }

  // require, verify-ca, and verify-full all validate the server certificate.
  // libpq "require" does not. This process does, in every environment.
  const ssl: {
    rejectUnauthorized: boolean;
    ca?: string | Buffer;
    servername?: string;
    checkServerIdentity?: () => undefined;
  } = {
    rejectUnauthorized: true,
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
    ssl.checkServerIdentity = () => undefined;
  } else {
    ssl.servername = host;
  }
  return ssl;
}

export function postgresTokenScope(host: string, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AZURE_POSTGRES_SCOPE?.trim();
  if (configured) return configured;
  if (host.endsWith(".usgovcloudapi.net")) {
    return "https://ossrdbms-aad.database.usgovcloudapi.net/.default";
  }
  return "https://ossrdbms-aad.database.windows.net/.default";
}

export function postgresAuthorityHost(host: string, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AZURE_AUTHORITY_HOST?.trim();
  if (configured) return configured.replace(/\/$/, "");
  if (host.endsWith(".usgovcloudapi.net")) return "https://login.microsoftonline.us";
  return "https://login.microsoftonline.com";
}

export async function acquirePostgresAccessToken(
  host: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const scope = postgresTokenScope(host, env);
  const authorityHost = postgresAuthorityHost(host, env);
  const now = Date.now();
  if (tokenCache && tokenCache.scope === scope && tokenCache.expiresOn - now > 5 * 60 * 1000) {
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

export function buildPoolConfig(
  overrides: PgPoolOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): pg.PoolConfig & { maxLifetimeSeconds?: number } {
  const connectionString = overrides.connectionString ?? resolveDatabaseUrl(env);
  const parsed = parsePostgresUrl(connectionString);
  const authMode = resolveDbAuthMode(env);
  const sslMode = resolvePgSslMode(env, connectionString);
  const user = authMode === "azure-identity" ? env.AZURE_POSTGRES_USER?.trim() || parsed.user : parsed.user;

  if (authMode === "azure-identity" && !user) {
    throw new Error(
      "azure-identity authentication requires a database user (URI user or AZURE_POSTGRES_USER)",
    );
  }

  const password =
    authMode === "azure-identity"
      ? () => acquirePostgresAccessToken(parsed.host, env)
      : parsed.password || undefined;

  const config: pg.PoolConfig & { maxLifetimeSeconds?: number } = {
    host: parsed.host,
    port: parsed.port,
    database: parsed.database,
    user,
    password: password as pg.PoolConfig["password"],
    ssl: buildSslConfig(sslMode, parsed.host, env),
    max: overrides.max,
    connectionTimeoutMillis: overrides.connectionTimeoutMillis,
    idleTimeoutMillis: overrides.idleTimeoutMillis ?? 30000,
    application_name: "imageflow",
  };

  if (authMode === "azure-identity") {
    config.maxLifetimeSeconds = overrides.maxLifetimeSeconds ?? 45 * 60;
  } else if (overrides.maxLifetimeSeconds != null) {
    config.maxLifetimeSeconds = overrides.maxLifetimeSeconds;
  }

  return config;
}

export function createPgPool(
  overrides: PgPoolOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): pg.Pool {
  const pool = new pg.Pool(buildPoolConfig(overrides, env));
  trackedPools.add(pool);
  const originalEnd = pool.end.bind(pool);
  pool.end = ((callback?: () => void) => {
    trackedPools.delete(pool);
    return callback ? originalEnd(callback) : originalEnd();
  }) as pg.Pool["end"];
  pool.on("error", (err) => {
    console.error(
      "[pg pool] idle connection error:",
      redactConnectionSecrets(err?.message || String(err)),
    );
  });
  return pool;
}

export async function closeAllPools(): Promise<void> {
  const pools = Array.from(trackedPools);
  trackedPools.clear();
  await Promise.all(
    pools.map(async (pool) => {
      try {
        await pool.end();
      } catch (err) {
        console.error(
          "[pg pool] close failed:",
          redactConnectionSecrets(err instanceof Error ? err.message : String(err)),
        );
      }
    }),
  );
}

export function redactConnectionSecrets(message: string): string {
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]")
    .replace(/(password|pwd)=([^\s&]+)/gi, "$1=[redacted]");
}
