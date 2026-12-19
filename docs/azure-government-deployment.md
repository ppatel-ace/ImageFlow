# Azure Government container deployment

This document describes how to run ImageFlow as one production container. It does not deploy anything.

The process that serves the app is `node dist/index.js`. `npm start` sets `NODE_ENV=production` and runs that file. `npm run dev` (`tsx server/index.ts`) is local development only.

ImageFlow does not hard-code a PostgreSQL host or database name. It reads `DATABASE_URL`. `JOBTRACK_DATABASE_URL` and `PRODUCTION_DATABASE_URL` are not read. Do not point this process at another application's database unless `DATABASE_URL` already does.

## Startup command and port

| Item | Value |
| --- | --- |
| Image command | `node dist/index.js` |
| Package script | `npm start` |
| Listen address | `0.0.0.0` |
| Port | `PORT`, default `5000` |
| Dockerfile | `EXPOSE 5000` |
| Health check | `GET /health/live` on `http://127.0.0.1:$PORT/health/live` |

The image build runs `npm ci` and `npm run build` (Vite, then esbuild of `server/index.ts` with packages external). `npm run check` is `tsc`. It is not an image gate: this repository already fails that command on existing TypeScript errors. `@azure/identity` is a production dependency and is not bundled. esbuild uses `--packages=external`, and it is not on an allowlist.

Schema changes are not part of container startup when `RUN_STARTUP_DDL` is unset. Apply them first, from a host that can reach the private database:

```bash
ENABLE_PG_TRGM=false PGSSLMODE=verify-full npm run db:deploy
```

`npm run db:deploy` runs `scripts/deploy-schema.ts`. It forces `RUN_STARTUP_DDL=true` for that process only and applies the same `CREATE TABLE` / `ALTER TABLE` / `CREATE INDEX` statements the web process used to run on first use. It does not `DROP`, `TRUNCATE`, or `DELETE`. There is no checked-in `migrations/` directory. Do not run `npm run db:push` against a live database as a substitute.

## Health probes

| Probe | Path | Success | What it checks |
| --- | --- | --- | --- |
| Liveness | `GET /health/live` | `200` `{"status":"ok"}` | The Node process is accepting HTTP |
| Readiness | `GET /health/ready` | `200` when `status` is `ok`, otherwise `503` | `SELECT 1` and the ImageFlow tables, columns, and indexes listed below |

Both routes are registered before JSON, SSO, and activity-audit middleware. A database outage does not block liveness.

Readiness JSON is `{ status, checks: { database, objects, session }, missing, error? }`. `checks.session` is `not_used`. ImageFlow does not use `connect-pg-simple` or any other database session store. ACE SSO is a signed cookie (`ace_sso`). Errors redact `postgresql://` URLs to `postgresql://[redacted]` and `password=` values to `[redacted]`.

Readiness does not call Microsoft Graph, SharePoint, SFTP, Google Drive, Teams webhooks, or ACE Hub. It does not fail when `pg_trgm` or a trigram index is absent.

`GET /health` remains the previous diagnostic payload. It reports whether SFTP and SharePoint settings are present. It does not print passwords or connection strings.

Use liveness for the container restart probe and readiness for the load-balancer probe. The process listens even when PostgreSQL is down, so liveness can succeed before the schema is present. Readiness stays `503` until `db:deploy` has created the objects below.

## Environment variables

An empty string is treated as unset. An explicit `true`/`1`/`yes`/`on` or `false`/`0`/`no`/`off` wins for the flags in this section.

Secret classification:

- **Secret:** passwords, client secrets, JWT secrets, Entra tokens, SFTP passwords, platform ingest secrets, certificate private keys, service-account JSON.
- **Identity:** tenant ids, client ids, host names, database name, non-secret usernames.
- **Config:** ports, feature flags, paths.

### Required for an initial Azure deployment

| Variable | Required | Secret | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes, for any database feature | Secret in password mode | The only URL this process reads. |
| `NODE_ENV` | Set by the image and `npm start` | Config | `production`. |
| `PGSSLMODE` | Yes for Azure Government PostgreSQL | Config | `verify-full` for a host that requires TLS. |
| `PORT` | No | Config | Default `5000`. |
| `DB_AUTH_MODE` | No | Config | `password` (default) or `azure-identity`. |
| `SSO_JWT_SECRET` | Required when `ENABLE_SSO=true` | Secret | ACE SSO cookie. The process still listens if it is missing. |
| `SSO_LOGIN_URL` | Required for the SSO redirect when SSO is on | Config | |
| `APP_URL` | No | Config | Public origin used when building an SSO redirect. |
| `ENABLE_SSO` | No | Config | SSO is off unless this is explicitly true. Ignored when `AUTH_MODE=azure-app-service`. |
| `AUTH_MODE` | No | Config | `legacy` (default) or `azure-app-service`. In azure mode the app trusts the `X-MS-CLIENT-PRINCIPAL` header that App Service authentication injects. Never enable on a process reachable without that platform in front. |
| `AZURE_AUTH_GROUP_IDS` | Yes in azure mode | Config | Comma/space list of Entra group **object IDs** allowed into the app. Display names never arrive; a principal without a listed group gets `403 group_not_authorized`. |
| `IMAGEFLOW_ADMIN_GROUP_IDS` | No | Config | Entra group object IDs whose members are admins (`/api/upload/stats`, `/api/admin/excel-import`). `IMAGEFLOW_ADMIN_EMAILS` and Entra roles containing "admin" also grant admin. |
| `ENABLE_SHAREPOINT` | Set `true` when Graph credentials are not yet the only signal you want | Config | Unset in production is on only when Azure Graph credentials are present. |
| `AZURE_TENANT_ID` | Required to upload to SharePoint | Identity | |
| `AZURE_CLIENT_ID` | Required to upload to SharePoint | Identity | |
| `AZURE_CLIENT_SECRET` or certificate pair | One of them | Secret | Certificate: `AZURE_CLIENT_CERT_PEM_BASE64` and `AZURE_CLIENT_CERT_KEY_BASE64`, or `AZURE_CLIENT_CERT_PATH` / `AZURE_CLIENT_CERT_KEY_PATH`. |
| `IMAGEFLOW_UPLOAD_WORKER` | Set `true` to drain the upload queue | Config | Unset in production does not start the worker. |

SharePoint site defaults already in the server, used when the matching variable is unset:

- `SHAREPOINT_SITE_HOSTNAME` default `aceelectronics.sharepoint.us`
- `SHAREPOINT_SITE_PATH` default `/sites/jobtravelerphotos`

`SHAREPOINT_SITE_ID` and `SHAREPOINT_DRIVE_ID` are optional overrides.

### Database authentication and TLS

| Variable | Required | Secret | Notes |
| --- | --- | --- | --- |
| `AZURE_POSTGRES_USER` | For `azure-identity` if the URI has no user | Identity | Entra principal name used as the PostgreSQL user. |
| `AZURE_POSTGRES_SCOPE` | No | Config | Default for a `*.usgovcloudapi.net` host is `https://ossrdbms-aad.database.usgovcloudapi.net/.default`. Otherwise `https://ossrdbms-aad.database.windows.net/.default`. |
| `AZURE_AUTHORITY_HOST` | No | Config | Default for a government host is `https://login.microsoftonline.us`. Otherwise `https://login.microsoftonline.com`. Passed only to the PostgreSQL credential. It does not change Graph. |
| `PGSSLROOTCERT` | No | Config (file path) | PEM path inside the container when the server certificate is not signed by a public CA already in the image. |
| `RUN_STARTUP_DDL` | No | Config | Unset is false in production and true in development. |
| `ENABLE_PG_TRGM` | No | Config | Unset is false in every environment. This app does not define trigram indexes. |
| `SHUTDOWN_TIMEOUT_MS` | No | Config | Default `15000`. Values below `1000` use `15000`. |

`DATABASE_SSL=true` used to set `rejectUnauthorized: false`. That setting is gone. Use `PGSSLMODE`. The pool is never built with `rejectUnauthorized: false`.

The pool size for the one shared pool is `8`. Idle timeout is `30000` ms. `maxLifetimeSeconds` is `2700` (45 minutes) only in `azure-identity` mode.

### Sessions and SSO

| Variable | Required | Secret | Notes |
| --- | --- | --- | --- |
| `ENABLE_SSO` | No | Config | Explicit true turns SSO on. Unset leaves it off. |
| `SSO_JWT_SECRET` | When SSO is on | Secret | |
| `SSO_LOGIN_URL` | When SSO is on | Config | |
| `APP_URL` | No | Config | |
| `APP_DOMAIN` | No | Config | Cookie domain. |
| `COOKIE_SECURE` | No | Config | `true` or `false` overrides the production default of Secure cookies. |

There is no `SESSION_SECRET` and no database session table.

### Schema and in-process jobs

| Variable | Required | Secret | Production default when unset |
| --- | --- | --- | --- |
| `RUN_STARTUP_DDL` | No | Config | `false` |
| `ENABLE_PG_TRGM` | No | Config | `false` in every environment |
| `ENABLE_EXCEL_SFTP_CRON` | No | Config | `false` |
| `IMAGEFLOW_UPLOAD_WORKER` | No | Config | `false` |
| `ENABLE_UPLOAD_CHECKIN_SWEEP` | No | Config | `false` |
| `ENABLE_UPLOAD_MONITOR` | No | Config | `false` |
| `ENABLE_DRIVE_MIGRATION_WORKER` | No | Config | `false` |

Development leaves those jobs enabled unless the variable is explicitly false. `ENABLE_PG_TRGM` stays false in development unless it is explicitly true.

`docker-compose.yml` is the existing Portainer stack. It sets `IMAGEFLOW_UPLOAD_WORKER` to `true` when that variable is empty, and `ENABLE_EXCEL_SFTP_SYNC` to `true` when that variable is empty. Those are explicit values inside the container. The new cron flags are not interpolated there, because an empty `${VAR:-}` in `environment:` would override `env_file`. Set them on the Azure container.

## Azure Government Graph and authority URLs

These are the URLs already in the server. Graph and SharePoint do not switch to commercial hosts.

| Use | URL |
| --- | --- |
| SharePoint token host | `https://login.microsoftonline.us` |
| SharePoint Graph | `https://graph.microsoft.us/v1.0` |
| SharePoint Graph scope | `https://graph.microsoft.us/.default` |
| PostgreSQL token scope for `*.usgovcloudapi.net` | `https://ossrdbms-aad.database.usgovcloudapi.net/.default` |
| PostgreSQL authority for a government host | `https://login.microsoftonline.us` |

Google Drive service-account tokens use `https://oauth2.googleapis.com/token`. That is the Google API, not Azure Graph.

## Database configuration

Every Pool is built by `createPgPool()` in `server/pgConfig.ts`. That is the Drizzle pool in `server/db.ts`. Session pools are not created. Scripts that open Postgres use the same module: `scripts/deploy-schema.ts` and `drizzle.config.ts` (URL only).

URL order:

1. `DATABASE_URL`

The pool receives discrete `host`, `port`, `user`, `database`, `password`, and `ssl` fields. It does not receive a `connectionString`.

### SSL modes

| `PGSSLMODE` | Behavior in this process |
| --- | --- |
| `disable` | TLS off. Production logs a warning. Do not use this for a host that requires TLS. |
| `require` | TLS on, `rejectUnauthorized: true`, hostname sent as `servername`. This is stricter than libpq. |
| `verify-ca` | TLS on, certificate chain validated, hostname check skipped. |
| `verify-full` | TLS on, certificate chain and hostname validated. |

If `PGSSLMODE` is unset, a `sslmode` query parameter of one of those four values is used. Otherwise production defaults to `verify-full` only when the host is Azure Database for PostgreSQL (`*.postgres.database.usgovcloudapi.net` or `*.postgres.database.windows.net`). Every other host, including the current Synology/LAN database, defaults to `disable` in every environment so an existing connection string with no `sslmode` keeps working. Set `PGSSLMODE=verify-full` explicitly when moving that database to Azure.

### Password mode

```text
DB_AUTH_MODE=password
PGSSLMODE=verify-full
DATABASE_URL=postgresql://<application-role>:<password>@<host>:5432/<database>
```

Local development keeps working with `DB_AUTH_MODE` unset and `DATABASE_URL=postgresql://...@127.0.0.1:5432/<database>`.

### Managed identity mode

node-postgres 8.x calls a `password` function once per new `Client`. `pg.Pool` builds each client from the original options, so the function runs again for every new connection. `maxLifetimeSeconds` is `2700` in this mode. The URI password is not passed. `process.env` is not modified. `DefaultAzureCredential` is loaded with a dynamic `import("@azure/identity")` and receives `authorityHost` as an option.

```text
DB_AUTH_MODE=azure-identity
PGSSLMODE=verify-full
AZURE_POSTGRES_USER=<entra-principal-name>
DATABASE_URL=postgresql://<entra-principal-name>@<host>:5432/<database>
```

`DefaultAzureCredential` checks environment credentials before managed identity. If `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, and `AZURE_CLIENT_SECRET` are all set, that app registration is used instead of the container identity. Those three names are also the SharePoint Graph app in this repo. Do not set `AZURE_CLIENT_SECRET` for the database unless that app is the intended PostgreSQL user. A user-assigned identity is selected by setting `AZURE_CLIENT_ID` to the identity's client id and not setting a client secret.

## Production schema

There is no `migrations/` directory. `drizzle.config.ts` still points `drizzle-kit` at `./migrations`, and `npm run db:push` is not the production path.

Startup DDL, applied by `npm run db:deploy` and by the first use of each feature when `RUN_STARTUP_DDL` is true:

| Object | Statement |
| --- | --- |
| `imageflow_upload_jobs` | `CREATE TABLE` if missing, then `ALTER TABLE ... ADD COLUMN IF NOT EXISTS sharepoint_item_id` |
| `imageflow_upload_jobs_status_next_idx` | `CREATE INDEX IF NOT EXISTS` on `(status, next_attempt_at)` |
| `imageflow_upload_jobs_user_idx` | `CREATE INDEX IF NOT EXISTS` on `(user_id)` |
| `imageflow_upload_history` | `CREATE TABLE` if missing, then the two indexes below |
| `imageflow_upload_history_uploaded_at_idx` | `CREATE INDEX IF NOT EXISTS` on `(uploaded_at DESC)` |
| `imageflow_upload_history_user_id_idx` | `CREATE INDEX IF NOT EXISTS` on `(user_id)` |
| `imageflow_custom_work_orders` | `CREATE TABLE IF NOT EXISTS` |
| `imageflow_part_overrides` | `CREATE TABLE IF NOT EXISTS` |
| `imageflow_drive_migration_runs` | `CREATE TABLE IF NOT EXISTS` |
| `imageflow_drive_migration_items` | `CREATE TABLE IF NOT EXISTS` |
| `imageflow_drive_migration_items_claim_idx` | `CREATE INDEX IF NOT EXISTS` on `(run_id, status, next_attempt_at)` |

No `CREATE EXTENSION` is in that list. The Drizzle `users` table in `shared/schema.ts` is not created at startup and is not required.

When `RUN_STARTUP_DDL` is false, those functions check the objects and throw `Missing required database objects: ...` with the missing names. They do not change schema. The process still listens. `/health/ready` reports the same names.

`pg_trgm` is unused. ImageFlow search is exact lookup of work orders and part numbers from the Excel file plus SQL equality on its own tables. `TRIGRAM_INDEX_STATEMENTS` is empty. Do not invent trigram indexes.

When `ENABLE_PG_TRGM` is unset or `false`:

- startup and `db:deploy` do not run `CREATE EXTENSION pg_trgm`
- no trigram index is created
- `pg_trgm` is not a required object
- the log line is `[DB] ImageFlow search remains functional. Trigram indexes were not created. Contains and fuzzy searches may be slower.`

When `ENABLE_PG_TRGM=true`:

- `db:deploy` runs `CREATE EXTENSION IF NOT EXISTS pg_trgm`
- if that statement fails because the extension is unavailable, not allowlisted, or permission is denied, the command exits 1 and says so
- no index statement runs after that failure
- with `RUN_STARTUP_DDL` not true, process startup does not attempt the extension

On the Azure Government PostgreSQL server used by the other ACE apps, `pg_trgm` is not allowlisted. Leave `ENABLE_PG_TRGM` unset.

Readiness requires the tables, the `sharepoint_item_id` column, and the indexes in the table above. It does not require `pg_trgm`.

## Cron and replicas

The web process is the scheduler. There is no separate worker. Each job defaults off in production.

| Job | Flag | Lock key | Schedule |
| --- | --- | --- | --- |
| Excel SFTP refresh | `ENABLE_EXCEL_SFTP_CRON=true` | `874203201` | `20 7 * * *` America/New_York, plus one run 10 seconds after listen |
| Upload queue drain | `IMAGEFLOW_UPLOAD_WORKER=true` | `874203202` | every 2 seconds while the lock is held |
| Nightly check-in sweep | `ENABLE_UPLOAD_CHECKIN_SWEEP=true` | `874203203` | `15 2 * * *` America/New_York. Only scheduled when the upload worker holds its lock. |
| Upload queue monitor | `ENABLE_UPLOAD_MONITOR=true` | `874203204` | every 60 seconds while the lock is held |
| Drive migration copy | `ENABLE_DRIVE_MIGRATION_WORKER=true` | `874203205` | polls while a migration run is `running` |

The Excel job and the nightly sweep log, for each run:

- `[cron] <job> start`
- `[cron] <job> lock acquired` or `[cron] <job> lock skipped`
- `[cron] <job> complete runtimeMs=<n>` or `[cron] <job> failure runtimeMs=<n> <error>`

The upload worker, upload monitor, and migration worker take the lock once and hold it until shutdown. A replica that does not get the lock logs `lock skipped` and does not start that loop. Shutdown logs `complete` with the runtime, or `failure` if the unlock fails.

`ENABLE_EXCEL_SFTP_SYNC` still controls whether SFTP is allowed to run. The cron flag only controls the timer. The upload worker still claims rows with `FOR UPDATE SKIP LOCKED`. The advisory lock is what keeps a second replica from draining at the same time.

When `ENABLE_DRIVE_MIGRATION_WORKER` is off, startup does not mark an interrupted `scanning` run as failed. Turn the flag on to resume that cleanup. `ENABLE_UPLOAD_CHECKIN_SWEEP` is logged as disabled only after the upload worker has acquired its lock.

`docker-compose.yml` currently injects `IMAGEFLOW_UPLOAD_WORKER=true` when the host variable is empty, so a Portainer stack that uses that file keeps the worker. Set `ENABLE_EXCEL_SFTP_CRON=true` on a container that should keep the 7:20 AM Excel pull. Set `ENABLE_UPLOAD_CHECKIN_SWEEP=true` to keep the 2:15 AM check-in sweep. Set `ENABLE_UPLOAD_MONITOR=true` to keep the Teams alert loop.

## WebSocket

The server does not attach a WebSocket. `ws` is a dependency and is not imported by `server/`. No path, no session affinity, and no `Upgrade` / `Connection` requirement exist for this application. Presence is not tracked in memory.

## External integrations

Unset in production means enabled only when that integration's own credentials are present. Unset in development means enabled, and the existing missing-credential error still applies. Explicit `false` disables it even when credentials exist.

A disabled user-facing route returns HTTP 503 `{ error, code: "INTEGRATION_DISABLED", integration }`. Background sinks return without throwing. A disabled SharePoint call during an upload is classified as `blocked` so the worker pauses instead of retrying the photo.

| Flag | Credentials that count as configured | When disabled |
| --- | --- | --- |
| `ENABLE_SHAREPOINT` | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, and a client secret or certificate | `POST /api/upload/sharepoint`, `POST /api/upload/gdrive`, and `POST /api/upload/checkin-sweep` return 503. Graph calls throw `IntegrationDisabledError`. |
| `ENABLE_EXCEL_SFTP_SYNC` | `SFTP_HOST`, `SFTP_USER`, and `SFTP_PASSWORD` or `SFTP_PASSWORD_B64` | `POST /api/check-excel-updates` returns 503. Work-order routes answer from the workbook already on disk and do not open SFTP. |
| `ENABLE_GOOGLE_DRIVE` | `GOOGLE_SERVICE_ACCOUNT_JSON` | Drive migration routes return 503. This is the service-account reader, not the Replit connector. |
| `ENABLE_PLATFORM_INGEST` | `PLATFORM_INGEST_URL` and `PLATFORM_AUDIT_INGEST_SECRET` or `PLATFORM_INGEST_SECRET` | Activity audit and `POST /api/usage-events` do not call ACE Hub. |
| `ENABLE_UPLOAD_ALERTS` | `IMAGEFLOW_ALERT_WEBHOOK` | The monitor does not POST to Teams. |
| `ENABLE_EXCEL_DRIVE_SYNC` | Replit identity only (`REPL_ID`, `REPL_IDENTITY`, or `WEB_REPL_RENEWAL`) | See below. |
| `ENABLE_SSO` | Explicit true only. Unset stays off. | SSO routes do not require a login. |

SFTP also reads `SFTP_PORT` (default 22), `SFTP_REMOTE_DIRS` (default `/mnt/sage,/mnt/import`), and `SFTP_PASSWORD_DOLLAR_ESCAPE`.

Other variables the server already reads, not new flags: `IMAGEFLOW_ADMIN_EMAILS`, `IMAGEFLOW_UPLOAD_CONCURRENCY`, `IMAGEFLOW_NON_PART_CODES`, `IMAGEFLOW_MIGRATION_CONCURRENCY`, `IMAGEFLOW_ALERT_WEBHOOK`, `GDRIVE_MIGRATION_ROOT_ID`, `PLATFORM_INGEST_URL`, `PLATFORM_AUDIT_INGEST_SECRET`.

### Replit Google Drive

`server/gdrive.ts` is the Replit connector (`@replit/connectors-sdk`). The running server does not import it. Photo upload routes named `gdrive` call SharePoint:

- `POST /api/upload/sharepoint`
- `POST /api/upload/gdrive` (same handler as SharePoint)

Outside Replit the connector throws `IntegrationDisabledError` (`replit-google-drive`) even if `ENABLE_EXCEL_DRIVE_SYNC=true`. Azure must not expect that connector to answer.

What replaces it:

- Shop photo uploads stay on SharePoint (`server/sharepoint.ts`), which already uses `https://graph.microsoft.us`.
- The one-time Drive-to-SharePoint migration uses `GOOGLE_SERVICE_ACCOUNT_JSON` (`server/googleDriveReader.ts`). Share the Drive folder with that service account. Routes:
  - `GET /api/admin/drive-migration`
  - `POST /api/admin/drive-migration/scan`
  - `POST /api/admin/drive-migration/start`
  - `POST /api/admin/drive-migration/pause`
  - `POST /api/admin/drive-migration/retry-failed`
  - `GET /api/admin/drive-migration/items`

Those routes also require SharePoint. They return 503 when either integration is disabled.

Excel workbooks land in `attached_assets/` (next to the process, `/app/attached_assets` in the image). The image creates an empty directory. Mount a volume there or let SFTP write the Open Orders file. The image does not copy screenshots or sample workbooks from the repository.

## Graceful shutdown

`SIGTERM` and `SIGINT` stop cron scheduling and interval jobs (which releases advisory locks), stop accepting HTTP connections, and call `closeAllPools()`. There is no WebSocket server to close. The timeout is `SHUTDOWN_TIMEOUT_MS` (default 15 seconds, minimum 1 second). On timeout or a close error the process exits 1. A clean close exits 0.

## Container image

`Dockerfile` uses `node:20-bookworm-slim`.

The builder runs `npm ci` and `npm run build`. The lockfile's `package-firewall.replit.local` URLs are rewritten to `https://registry.npmjs.org` before `npm ci`. The final stage runs `npm ci --omit=dev`, copies `dist/`, creates an empty `attached_assets/`, and runs as `USER node`. `EXPOSE 5000`. The Docker `HEALTHCHECK` calls `/health/live` with `node` `fetch`. No secrets are copied. `@azure/identity` is installed with production dependencies and is not bundled.

`docker-compose.yml` remains the Portainer stack. It maps `${HOST_PORT:-8095}:5000` and sets `PORT=5000`. New flags are documented here instead of being added as empty interpolations.

## Rollback

1. Point the container back at the previous image and start it with `RUN_STARTUP_DDL=false`.
2. Leave additive tables, columns, and indexes in place. This change does not ship a down migration.
3. Do not run `DELETE`, `TRUNCATE`, or `DROP` against the ImageFlow database as part of rollback.
4. Set `ENABLE_EXCEL_SFTP_CRON=false`, `IMAGEFLOW_UPLOAD_WORKER=false`, `ENABLE_UPLOAD_CHECKIN_SWEEP=false`, `ENABLE_UPLOAD_MONITOR=false`, and `ENABLE_DRIVE_MIGRATION_WORKER=false` until the previous image is confirmed, so a mixed replica set cannot schedule the new locks and the old timers together.
5. Leave `ENABLE_PG_TRGM` unset.
6. Confirm `GET /health/live` and `GET /health/ready` on the restored container.

## Smoke test

Run these from a network that can open the container and, for readiness, the private database. Do not print `DATABASE_URL`.

1. `GET /health/live` returns 200 `{"status":"ok"}` even if PostgreSQL is unreachable.
2. With the database unreachable, `GET /health/ready` returns 503 and the body has no connection string and no `password=`.
3. After `npm run db:deploy` with `ENABLE_PG_TRGM` unset, `GET /health/ready` returns 200 with `checks.database` and `checks.objects` equal to `ok`, and `checks.session` equal to `not_used`.
4. The log contains the line that search remains functional and trigram indexes were not created.
5. With `ENABLE_SHAREPOINT=false`, `POST /api/upload/sharepoint` returns 503 `INTEGRATION_DISABLED`.
6. With `ENABLE_EXCEL_SFTP_SYNC=false`, `POST /api/check-excel-updates` returns 503 `INTEGRATION_DISABLED`.
7. With `ENABLE_GOOGLE_DRIVE=false`, `GET /api/admin/drive-migration` returns 503 `INTEGRATION_DISABLED`.
8. With the cron flags unset in production, the log says `excelSftp`, `uploadWorker`, `uploadMonitor`, and `driveMigration` are disabled.
9. With `IMAGEFLOW_UPLOAD_WORKER=true` on one replica, the log says `uploadWorker` lock acquired. A second replica logs lock skipped.
10. Send `SIGTERM` and confirm the process logs shutdown and exits.
