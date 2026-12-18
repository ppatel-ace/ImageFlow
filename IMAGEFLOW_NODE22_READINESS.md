# ImageFlow Node 22 readiness

Date: 17 December 2026

## Deploy this commit

Required source: `azure-dev/imageflow` (`origin/azure-dev/imageflow`)

Parent of this change: `07e679c1799151fa1a0ad204f54ea31f4e2f11d3`

Do not deploy the image currently in ACR. That tag is `dev-f0971b03`, built from `f0971b0353d1af7b61f1e4b5dae05e67cf27b590`. That commit has the same file tree as `07e679c1` and is still Node 20, and it is not the `azure-dev/imageflow` tip.

Deploy the commit that adds this file, on top of `07e679c1`. Its subject is "Build ImageFlow on Node 22 for the Azure image." The full SHA is the `git rev-parse HEAD` of that commit. It was created locally on branch `imageflow-node22` and has not been pushed. `origin/azure-dev/imageflow` stays at `07e679c1` until this commit is pushed there.

## Image

| Item | Value |
| --- | --- |
| Base | `node:22-bookworm-slim` |
| Node | v22.24.0 |
| npm | 10.9.9 |
| Base digest | `sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070` |
| Local tag | `imageflow:node22` |
| Image manifest | `sha256:bbd19d567c7bcc0ceca539c392fba62a14f8412208881e326ae94ef8ce879bc5` |

Both Dockerfile stages use Node 22. The build stage runs `npm ci` and `npm run build`. The runtime stage runs `npm ci --omit=dev`, copies `dist`, creates an empty `attached_assets` directory, and runs as `USER node`. `PORT` is 5000. The image `HEALTHCHECK` calls `GET /health/live`.

`server.listen` still passes `reusePort: true`. Node v22.24.0 accepts that option on Linux.

## Commands on Node 22

Run inside `node:22-bookworm-slim` after rewriting the lockfile's `package-firewall.replit.local` URLs to `https://registry.npmjs.org`, which is the same rewrite the Dockerfile performs.

| Command | Result |
| --- | --- |
| `npm install` | Exit 0. 643 packages. npm 10.9.9. |
| `npm run lint` | Exit 1. `package.json` has no `lint` script and the repo has no project ESLint config. |
| `npm run check` | Exit 0 (`tsc`). |
| `npm test` | Exit 0. 35 passed, 0 failed. |
| `npm run build` | Exit 0. Vite production build and `dist/index.js` (205.9 kB). |
| `docker build -t imageflow:node22 .` | Exit 0. Build stage `npm ci` added 643 packages. Runtime `npm ci --omit=dev` added 544 packages. |

`npm ci` in the image succeeded on Node 22. No install retry or Dockerfile install-command change was required.

## Typecheck fixes

`tsc` failed on the Node 20 source for three reasons that also fail under the previous toolchain. They are fixed in this commit so the Node 22 gate is green. Request behavior is unchanged.

- `server/azureAppServiceAuth.ts` now uses `Array.from(new Set(...))`. The project has no `target`, so `tsc` defaults to ES5 and rejected spreading a `Set`. Node 22 already runs the spread; this only makes the typecheck match that runtime.
- `server/aceSso.ts` `requireAceSsoApp` no longer returns the Express `Response` from a middleware annotated as `void`. It still sends the same 401 and 403 JSON and returns.
- `client/src/components/examples/ImageUploadForm.tsx` no longer passes `onSubmit`. `ImageUploadForm` takes no props.

## Azure sign-in

`AUTH_MODE` still defaults to `legacy`. `AUTH_MODE=azure-app-service` still selects Easy Auth. `authorizeAzurePrincipal` still rejects a missing principal with 401 `malformed_principal`, and still accepts a principal whose group object id is in `AZURE_AUTH_GROUP_IDS`.

`server/azureAppServiceAuth.test.ts` passed on Node 22 (tests 1–9). `requireAceSsoApp` in `server/aceSso.ts` still calls `resolveAuthMode` and `authorizeAzurePrincipal` before the legacy SSO cookie path.

## Health

Checked on the built image `imageflow:node22`, with only the environment the Dockerfile sets (`NODE_ENV=production`, `PORT=5000`). No database and no integration secrets.

| Request | Result |
| --- | --- |
| `GET /health/live` | 200 `{"status":"ok"}` |
| `GET /health/ready` | 503 `{"status":"unavailable","checks":{"database":"fail","objects":"skipped","session":"not_used"},"error":"DATABASE_URL is not set"}` |
| `GET /health` | 200. `sftp.configured` is false. `sharepoint.azureCredentialMode` is `none`. `uploadWorker.started` is false. |

Liveness does not touch PostgreSQL. Readiness stays unavailable until `DATABASE_URL` is set and the required objects exist. That matches `server/health.test.ts`, which also passed.

## Closed integrations

Production with these variables unset leaves the jobs off (`isJobEnabled` in `server/integrations.ts`). The image does not set them.

| Check | Production default with the variable unset and no credentials | Image boot log |
| --- | --- | --- |
| SFTP | `ENABLE_EXCEL_SFTP_CRON` job is off. `ENABLE_EXCEL_SFTP_SYNC` stays off without `SFTP_HOST`, `SFTP_USER`, and a password. | `[cron] excelSftp disabled` and `ENABLE_EXCEL_SFTP_SYNC=(unset)`, `configured=false` |
| SharePoint | Graph photo upload stays off. Managed identity stays off unless `ENABLE_SHAREPOINT` is explicitly true. With no tenant, client, secret, or certificate, `isSharePointIntegrationEnabled()` is false. | `azureCredentialMode` `none` |
| Upload worker | `IMAGEFLOW_UPLOAD_WORKER` job is off. | `[cron] uploadWorker disabled`, `uploadWorker.started` false |
| Google Drive migration | `ENABLE_DRIVE_MIGRATION_WORKER` is off. The service-account reader stays off without `GOOGLE_SERVICE_ACCOUNT_JSON`. | `[cron] driveMigration disabled` |

A direct probe on Node 22 with `NODE_ENV=production` and those variables deleted returned false for the SFTP cron, the SFTP integration, the upload worker, the Drive migration worker, SharePoint, and Google Drive.

The image log also says there is no Open Orders workbook in `attached_assets`. The image does not copy workbooks. Work-order lookup stays empty until a file is mounted. That startup line is not an SFTP connection.

`docker-compose.yml` is the Portainer stack. When its host variables are empty it still injects `IMAGEFLOW_UPLOAD_WORKER=true` and `ENABLE_EXCEL_SFTP_SYNC=true`. Azure App Service does not read that file. The container built here does not enable those flags.

## Not in this change

- No lint script was added.
- `package.json` engines and `@types/node` stay as they were (`@types/node` 20.16.11). `tsc` passed with those types on the Node 22 runtime.
- Dependency versions were not bumped. npm audit reported existing vulnerabilities; they were not changed here.
