# Answers for Fred — 15 December 2026, 2:16 PM ET

These answers are for the open questions in "App build decisions and remaining questions for Shivam, update 2." Decisions Fred already marked as agreed are not reopened. No secret values are included. Inventory was not re-read today because this environment cannot see `ppatel-ace/inventory-vault`.

The sign-in header reader is written on local branches that have not been committed or pushed. It is not in any image. Inventory does not have it. Do not treat it as shipped.

## Answers

| # | Answer |
| --- | --- |
| A1 | The repo cannot see who still types a password. The server still has `POST /api/auth/login` and hashes passwords with `PEPPER_SECRET` (`server/routes.ts`). `DEBUG_LOGIN` is only a compose default of false. The server does not read it. Carry `PEPPER_SECRET` from the password manager. Do not generate a new one. Do not turn `DEBUG_LOGIN` on. Disable the password route only after an estimator confirms nobody uses it. |
| A2 | Keep both routes off for the first deploy. When the buy list is turned on later, call `POST /api/internal/cron/buy-list-auto-process` once a day. That route syncs the SharePoint index and then processes new files. `POST /api/internal/cron/buy-list-sp-sync` only refreshes the index, so a second daily call is not required. No clock time is in the code. The old Hub schedule is not in this repo. |
| A3 | None of the `ENABLE_CRON_*` jobs should be on at cutover. Also set `JOBTRACK_SCHEDULED_EMAILS=false`. If that variable is left empty and `NODE_ENV=production`, scheduled mail is allowed (`server/scheduler.ts` `isScheduledOutboundEmailEnabled`). Jobs that send mail: `ENABLE_CRON_AUTO_PAUSE_EMAIL`, `ENABLE_CRON_CAPACITY_REPORT`, `ENABLE_CRON_EOD_REPORT`, `ENABLE_CRON_SHIPPED_ITEMS_REPORT` (Fridays 9:30 AM ET), `ENABLE_CRON_CALIBRATION_REMINDER`, `ENABLE_CRON_ESTIMATOR_WEEKLY_REPORT` (Mondays 7:30 AM ET), `ENABLE_CRON_ESTIMATOR_MONTHLY_REPORT` (1st of the month, 7:30 AM ET). `ENABLE_CRON_HISTORY_CLEANUP` deletes old rows at 3:00 AM ET. Leave that off too. |
| A4 | None of these are on for the first deploy. Do not put mail credentials in `AZURE_CLIENT_SECRET`. JobTrack: `MS365_TENANT_ID`, `MS365_CLIENT_ID`, `MS365_CLIENT_SECRET`, `MS365_FROM_EMAIL`. Default transport is Graph at `login.microsoftonline.us` and `graph.microsoft.us`. SMTP is only if `MS365_EMAIL_TRANSPORT=smtp`, then `smtp.office365.us:587`. Estimate Pro: `O365_TENANT_ID`, `O365_CLIENT_ID`, `O365_CLIENT_SECRET`, `O365_SENDER_EMAIL`. Graph is chosen when `O365_SMTP_HOST` ends in `.us`. GuestFlow, when it moves: `EMAIL_TENANT_ID`, `EMAIL_CLIENT_ID`, `EMAIL_CLIENT_SECRET`, `EMAIL_FROM`. That code sends through Graph, not SMTP. ImageFlow does not send mail. Inventory was not re-read today. The earlier compose read used `O365_TENANT_ID`, `O365_CLIENT_ID`, and `O365_CLIENT_SECRET`. Confirm those names in `inventory-vault` before creating the secrets. Each app needs its own app registration. None of them should reuse another's secret. |
| A5 | Not for the first deploy, and not required for the app to start. `IMAGEFLOW_ALERT_WEBHOOK` posts stuck-upload alerts to Teams (`server/uploadMonitor.ts`). Leave it unset. If it is turned on later it must be a GCC High webhook, and the firewall has to allow that host. The URL is a secret. |
| A6 | Yes. Dev/Test tags are `dev-<git-sha>`. Production tags are `1.0.0`, then `1.0.1`, and so on. Never `latest`. The first push Fred already named as `1.0.0` does not contain the header reader. Put the header reader in a later tag. Do not rebuild `1.0.0` in place. |
| A7 | No week. Photo upload still uses an app secret or a certificate (`server/sharepoint.ts` in ImageFlow). Managed identity for SharePoint is not in the current code. Leave photo features off until that change is in a tagged image. Inventory was not re-read today. |
| B1 | Use `ace_user_registry.role` for this change. JobTrack already treats admin, root, engineer, supervisor, and sales as elevated roles from that table (`server/effectiveAccess.ts`). The header reader does not read a second Entra admin group. Creating `app-*-admins` now would not change who is an admin until a later code change. Do not block go-live on those groups. |
| B2 | No week. Blob upload is not written. The only local change is an optional `FLOOR_PLAN_DIR`, and it is not committed. First boot does not need floor plans. When the Blob code exists, copy the files from the current server directory `uploads/floor-plans` into the container. That copy is a person with access to the old host, not an app feature. |
| B3 | No week. Local uncommitted branches have a header reader for ImageFlow, JobTrack, and Estimate Pro. GuestFlow has one for staff routes only. Inventory does not. Nothing is pushed, and nothing is in an image. Production go-live stays unscheduled until those branches are reviewed, committed, and tagged. |

## What this means for the build Fred is starting

Azure ImageFlow must set `ENABLE_SSO=true` so the current image does not treat callers as `local-dev`. That image still expects the old cookie, so sign-in will fail closed. That matches "deploy and check, but nobody can sign in." Do not set `ENABLE_SSO=true` on the Portainer stack. Portainer keeps its current flag.

`trust proxy` is still unset on the ImageFlow code Fred would get from the current main branch. The `Access-Control-Allow-Origin: *` header and the SFTP password shape on `GET /health` are still there. Those Production fixes are not in `1.0.0` unless someone adds them before the tag is built.

Estimate Pro's hard-coded session fallback is removed only on the uncommitted local branch. The current main line still has it. Fred should keep setting `SESSION_SECRET` from Key Vault either way.

GuestFlow health routes and the non-root user exist only on the uncommitted local branch. The remote GuestFlow tree Fred can build today still has neither.

## Evidence

| Answer | File | What it shows |
| --- | --- | --- |
| A1 | EstimateFlow `server/routes.ts` near the `/api/auth/login` handler, and `docker-compose.yml` `DEBUG_LOGIN` | Password login still exists. `DEBUG_LOGIN` is not read by the server. |
| A2 | EstimateFlow `server/routes.ts` buy-list cron handlers | Auto-process syncs, then processes. Both stay behind `PLATFORM_CRON_SECRET`. |
| A3 | JobTrack `server/scheduler.ts` `isScheduledOutboundEmailEnabled` and the cron expressions cited above | Unset scheduled-email flag sends in production. Cron flags themselves default off in production. |
| A4 | JobTrack `server/emailService.ts`, EstimateFlow `server/email.ts`, GuestFlow `server/email.ts` | Separate variable names. None of them are `AZURE_CLIENT_SECRET`. |
| A5 | ImageFlow `server/uploadMonitor.ts` | Webhook is optional and off when unset. |
| A7 | ImageFlow `server/sharepoint.ts` lines 1-6 | Client secret or certificate, not the web app's managed identity. |
| B1 | JobTrack `server/effectiveAccess.ts` `ELEVATED_REGISTRY_ROLES` | Admin comes from the registry role. |
