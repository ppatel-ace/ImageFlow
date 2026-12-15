# ImageFlow Azure Government deployment assessment

Repository: ppatel-ace/imageflow. Inspected branch or ref: cursor/ca-cert-read-fedb, even with origin/main at inspection. Generated 15 December 2026, 1:36 PM America/New_York.

Status labels used below: Confirmed from code, Inferred from code, NEEDS CONFIRMATION.

## 1. Executive summary

**Readiness: Code changes required.**

ImageFlow (Ace Image Organizer) is a tablet-oriented work-order photo app. Technicians pick a work order, capture photos or short videos, and the server uploads them to SharePoint. Work-order numbers come from a Sage Open Orders workbook pulled over SFTP, not from JobTrack. The server is Node.js and Express. The browser is React. Confirmed from README.md, replit.md, and server/index.ts. The container can listen on Azure. Production sign-in cannot be turned on yet: ENABLE_SSO defaults off, and when it is off every API user is a synthetic local-dev user. The process does not read the App Service principal header. SharePoint uses an app registration, not the web app managed identity. The Sage pull targets a private host.

Major blockers:
- Sign-in does not read X-MS-CLIENT-PRINCIPAL. With ENABLE_SSO unset, requireAceSsoApp injects a local-dev user (server/aceSso.ts around line 219).
- Photos go to SharePoint through a client secret or certificate against login.microsoftonline.us and graph.microsoft.us (server/sharepoint.ts lines 19-24). That is not the App Service managed identity.
- The Open Orders workbook is downloaded by SFTP and written under attached_assets, which is container-local (server/sftpImport.ts lines 245-251). The compose default host is 192.2.150.2 (docker-compose.yml line 50).
- GET /health/ready returns 503 when DATABASE_URL is unset (server/health.ts lines 41-46). A ready probe requires the database even though liveness does not.

Recommended next action: Deploy the 1.0.0 image to Dev with Easy Auth off, SharePoint and SFTP flags off, and the database migrated by npm run db:deploy. Do not call that Production go-live.

## 2. Application identity

- Confirmed name: ImageFlow. replit.md title is Ace Image Organizer. package.json name is rest-express, which is the template name, not the product name.
- Business purpose: Capture work-order photos and videos and store them in SharePoint. Confirmed, replit.md lines 5-6 and server/sharepoint.ts lines 1-6.
- Repository: ppatel-ace/imageflow
- Branch inspected: cursor/ca-cert-read-fedb. git log showed it even with origin/main.
- Version: package.json version 1.0.0. Compose image tag defaults to latest (docker-compose.yml line 9). Do not deploy latest.
- Owner: NEEDS CONFIRMATION. Not named in README.md.
- Users: Technicians on tablets. Confirmed, replit.md line 5. Capacitor app id com.workorder.app (capacitor.config.ts lines 4-6).
- URLs in code: APP_URL default https://image.aceelectronics.com and SSO_LOGIN_URL https://sso.aceelectronics.com (docker-compose.yml lines 18-19).
- Existing host: Portainer. Host port default 8095 to container 5000 (docker-compose.yml lines 10-11).

## 3. Technology stack

| Technology | Detected version | Purpose | Evidence |
| --- | --- | --- | --- |
| Node.js | 20 (image node:20-bookworm-slim) | Runtime | Dockerfile lines 3 and 12 |
| Express | 4.21.2 | HTTP API | package.json line 66 |
| React | 18.3.1 | Browser UI | package.json line 78 |
| Vite | 6.4.3 | Frontend build | package.json line 122 |
| TypeScript | 5.6.3 | Language | package.json line 121 |
| Drizzle ORM and pg | drizzle-orm 0.45.2, pg 8.13.1 | PostgreSQL | package.json lines 63 and 95 |
| @azure/identity | 4.8.0 | PostgreSQL token only | package.json line 96 |
| node-cron | 4.2.1 | Excel pull schedule | package.json line 75; server/scheduler.ts |
| Tests | node:test via tsx | Unit tests | package.json line 11 |

## 4. Application architecture

Entry point is server/index.ts. It loads .env, registers /health/live and /health/ready before other middleware (lines 36-37), registers routes, and only then calls server.listen on 0.0.0.0 (lines 233-239). After listen it starts the Excel scheduler, the upload worker, the upload monitor, and the Drive migration worker (lines 249-252). The React client is built into dist/public and served by Express in production (lines 198-229). Photos are held in memory by multer, staged in PostgreSQL, then sent to SharePoint. There is no separate worker process and no message queue. The Excel job uses a PostgreSQL advisory lock (server/scheduler.ts lines 7 and 65).

Request flow, confirmed pieces only:

Browser -> Express on port 5000 -> PostgreSQL (upload queue and history) and Microsoft Graph SharePoint. A separate scheduled path reads Sage over SFTP into attached_assets. Microsoft Entra is not on this request path today.

## 5. Container assessment

Dockerfile is a two-stage build from node:20-bookworm-slim. Builder runs npm ci and npm run build (lines 7-10). Runtime runs npm ci --omit=dev, copies dist only, creates attached_assets, chowns /app to node, and sets USER node (lines 16-22). It does not run as root. EXPOSE 5000. HEALTHCHECK calls /health/live (lines 25-26). CMD is node dist/index.js (line 27). .dockerignore excludes node_modules, dist, .git, .env, deploy_vendor, attached_assets, certs, and markdown (lines 1-12). The builder still copies the rest of the tree, including the android project. Inferred: that makes the build context larger than the runtime image. No build args. Compose publishes host 8095. The container writes attached_assets at runtime.

Image name to push: `ace-image-organizer`. Dev tag convention: `ace-image-organizer:dev-&lt;git-sha&gt;`. Production tag convention: `ace-image-organizer:1.0.&lt;n&gt;` and never `latest`. Confirmed compose default, where one exists, is stated in the container notes. The registry login server is NEEDS CONFIRMATION.

Build: `docker build -t ace-image-organizer:&lt;IMAGE_TAG&gt; -f Dockerfile .`

Tag: `docker tag ace-image-organizer:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/ace-image-organizer:&lt;IMAGE_TAG&gt;`

Push: `docker push &lt;ACR_LOGIN_SERVER&gt;/ace-image-organizer:&lt;IMAGE_TAG&gt;`

## 6. Port and startup settings

The container command is the startup command in the table. The process serves HTTP. App Service terminates HTTPS.

| Setting | Value | Evidence |
| --- | --- | --- |
| Container port | 5000 | Dockerfile line 23 and server/index.ts line 233 |
| WEBSITES_PORT | 5000 | App Service must be told the container port. Inferred from the listen port. |
| Startup command | node dist/index.js | Dockerfile line 27 and package.json start script line 9 |
| Health path | /health/live | server/health.ts lines 95-97 |
| Expected liveness | HTTP 200 and JSON status ok | server/health.ts lines 95-97 |
| Readiness | /health/ready: HTTP 200 when the database and required imageflow_* objects exist, otherwise 503 | server/health.ts lines 39-47 and 99-102 |
| HTTPS | Terminated by App Service or the reverse proxy. The process listens on HTTP. | Container EXPOSE and listen host 0.0.0.0. |
| WebSockets | Not used. No WebSocketServer in server/. | Search of server/*.ts found no WebSocketServer |
| Always On | Recommended. The process runs in-process jobs. | Section 4. |
| Worker count | One container process. Do not set a Node cluster. NEEDS CONFIRMATION only if a second replica is required. | No cluster module was found in the entry files reviewed. |

## 7. Authentication and authorization

Today this is cookie JWT authentication, and it is off unless ENABLE_SSO is true, 1, on, or yes (server/env.ts lines 34-37). The cookie name is ace_sso. The verifier requires SSO_JWT_SECRET and checks sub and email (server/aceSso.ts lines 11-20 and 145). The login URL is SSO_LOGIN_URL with redirect_uri set to APP_URL/api/auth/sso/callback (server/aceSso.ts lines 190-200). There is no MSAL login in this server and no read of X-MS-CLIENT-PRINCIPAL. Group enforcement is the apps array on the old token, not an Entra group id. Cookie Secure follows COOKIE_SECURE or NODE_ENV=production (server/aceSso.ts lines 115-117). trust proxy is not set in server/index.ts.

Recommendation: **A. App Service authentication, after a code change.** The process already expects a user name, email, and an app allow-list. Easy Auth can supply the header. Shipping Easy Auth against this image will not work, because the code still looks for the ace_sso cookie and otherwise treats the caller as local-dev.

Planned groups for this app: app-imageflow-dev and app-imageflow-prod (proposed names from the deployment plan, not string literals in this repo). The code does not read those group names today. Code changes are required before Easy Auth can enforce them. Confirmed by the absence of X-MS-CLIENT-PRINCIPAL in the server tree reviewed, and by the cookie checks cited above.

Dev redirect, proposed: `https://&lt;APP&gt;.dev.azureapps.aceelectronics.com/.auth/login/aad/callback`. Production redirect, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/login/aad/callback`. Logout, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/logout`. Hostnames are NEEDS CONFIRMATION. The code today builds the SSO callback as APP_URL plus the path cited in the auth section, not an Easy Auth callback.

Graph permissions: only where section 12 shows a Graph call. Easy Auth itself needs the openid, profile, and email scopes plus the group claim. NEEDS CONFIRMATION for the exact group claim configuration in Entra.

## 8. Database assessment

PostgreSQL via the pg driver. The only URL read is DATABASE_URL (server/pgConfig.ts lines 52-63). The database name is whatever path is in that URL. NEEDS CONFIRMATION for the Azure name. The planning name imageflow is not hard-coded. Tables are created without a schema qualifier. tableExists checks table_schema public (server/db.ts lines 111-116). Required objects include imageflow_upload_jobs, imageflow_upload_history, imageflow_custom_work_orders, imageflow_part_overrides, and the drive-migration tables (server/schemaBootstrap.ts lines 17-50). Pool max is 8 (server/db.ts line 29). Idle timeout is 30 seconds (server/pgConfig.ts line 248). SSL defaults to verify-full only for Azure Database hostnames in production. Other hosts, including the current LAN database, default to disable (server/pgConfig.ts lines 117-134). A missing PGSSLROOTCERT file is logged and ignored (lines 160-166). DB_AUTH_MODE azure-identity uses DefaultAzureCredential and the government token scope when the host ends in usgovcloudapi.net (lines 176-188). Startup DDL is off in production unless RUN_STARTUP_DDL is true (server/schemaBootstrap.ts lines 85-88). npm run db:deploy forces it on for that command (scripts/deploy-schema.ts line 11). pg_trgm is unused. ENABLE_PG_TRGM has no index statements (server/schemaBootstrap.ts line 53). No seed script was found.

Deployment rights: the migration command in this section may CREATE and ALTER. Run it as a deployer role, not as the runtime login, except where the section says the process itself migrates on startup.

Runtime rights: SELECT, INSERT, UPDATE, DELETE on the tables the app owns, plus the extra grants named in this section. No CREATE or DROP for the runtime login when startup DDL is off.

## 9. Environment variables

| Variable | Purpose | Required | Example format | Dev/Prod difference | Sensitive | Location | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PORT | Listen port | No | 5000 | Same | No | App Service setting | server/index.ts:233 |
| DATABASE_URL | PostgreSQL URL | Yes for readiness | postgresql://user@host:5432/db | Different host and database | Yes | Key Vault | server/pgConfig.ts:52-63 |
| DB_AUTH_MODE | password or azure-identity | No | azure-identity | Same mode, different identity | No | App Service setting | server/pgConfig.ts:66-70 |
| PGSSLMODE | TLS mode | No | verify-full | verify-full on Azure | No | App Service setting | server/pgConfig.ts:117-134 |
| AZURE_POSTGRES_USER | Entra database user | For azure-identity | identity name | Different per environment | No | App Service setting | server/pgConfig.ts:226 |
| RUN_STARTUP_DDL | Create tables on use | No | false | false in both Azure envs | No | App Service setting | server/schemaBootstrap.ts:85-88 |
| ENABLE_SSO | Require ace_sso cookie | No | false until header change | Off until the code change | No | App Service setting | server/env.ts:34-37 |
| SSO_JWT_SECRET | Verify ace_sso | Only while SSO is on | secret | Same value until SSO is removed | Yes | Key Vault | server/aceSso.ts:145 |
| AZURE_TENANT_ID | Graph token tenant | For SharePoint | guid | NEEDS CONFIRMATION if Dev uses another tenant | No | App Service setting | server/sharepoint.ts:140 |
| AZURE_CLIENT_ID | Graph app id | For SharePoint | guid | Separate app per environment is recommended | No | App Service setting | server/sharepoint.ts:141 |
| AZURE_CLIENT_SECRET | Graph secret | If no certificate | secret | Different per environment | Yes | Key Vault | server/sharepoint.ts:154 |
| AZURE_CLIENT_CERT_PEM_BASE64 | Graph certificate | Alternative to secret | base64 PEM | Different per environment | Yes | Key Vault | server/sharepoint.ts:69-78 |
| AZURE_CLIENT_CERT_KEY_BASE64 | Graph certificate key | With the certificate | base64 key | Different per environment | Yes | Key Vault | server/sharepoint.ts:85 |
| SFTP_HOST | Sage workbook host | For the Excel feature | host | Dev must not use Production | No | App Service setting | docker-compose.yml:50 |
| SFTP_PASSWORD | SFTP password | For the Excel feature | secret | Different per environment | Yes | Key Vault | server/sftpImport.ts:33 |
| SFTP_PASSWORD_B64 | SFTP password, base64 | Alternative | base64 | Different per environment | Yes | Key Vault | server/sftpImport.ts:24 |
| ENABLE_SHAREPOINT | Photo upload | No | false for first boot | Off until Graph is approved | No | App Service setting | server/sharepoint.ts:147-150 |
| ENABLE_EXCEL_SFTP_SYNC | Workbook pull | No | false for first boot | Off until the private path exists | No | App Service setting | server/sftpImport.ts:57-60 |
| ENABLE_EXCEL_SFTP_CRON | Daily 7:20 AM ET pull | No | false | Off in Production until approved | No | App Service setting | server/scheduler.ts:38 |
| IMAGEFLOW_UPLOAD_WORKER | Background SharePoint sender | No | false for first boot | On only when SharePoint is on | No | App Service setting | docker-compose.yml:30 |
| PLATFORM_INGEST_URL | ACE Hub audit | No | https host | Off. Hub is not moving. | No | Not recommended for first deploy | server/activityAudit.ts:204 |
| PLATFORM_AUDIT_INGEST_SECRET | Hub audit secret | No | secret | Do not set | Yes | Key Vault if ever enabled | server/activityAudit.ts:213 |
| GOOGLE_SERVICE_ACCOUNT_JSON | Drive migration key | No | json | Off in Production unless approved | Yes | Key Vault | .env.example line 19 |
| IMAGEFLOW_ALERT_WEBHOOK | Teams alert URL | No | https URL | Dev and Prod differ | Yes | Key Vault | server/uploadMonitor.ts:33 |
| SHUTDOWN_TIMEOUT_MS | Graceful stop | No | 15000 | Same | No | App Service setting | server/index.ts:154 |

Values are formats, not live secrets. A complete extra list may exist in docker-compose environment keys cited in the evidence column.

## 10. Azure Key Vault secrets

| Secret name | Purpose | Code reference | Scope | Required before deploy | Rotation |
| --- | --- | --- | --- | --- | --- |
| imageflow-database-url | PostgreSQL URL if it still contains a password | DATABASE_URL | Separate Dev and Prod | Yes | Rotate with the database password |
| imageflow-sso-jwt | ace_sso verification, only until Easy Auth ships | SSO_JWT_SECRET | Shared while the old SSO service lives | Only if ENABLE_SSO=true | Remove after the header change |
| imageflow-graph-secret | SharePoint app secret | AZURE_CLIENT_SECRET | Separate Dev and Prod | Only if certificate auth is not used | Rotate the app registration secret |
| imageflow-graph-cert | SharePoint certificate and key | AZURE_CLIENT_CERT_PEM_BASE64 and KEY | Separate Dev and Prod | Alternative to the secret | Certificate expiry |
| imageflow-sftp-password | Sage SFTP | SFTP_PASSWORD or SFTP_PASSWORD_B64 | Separate Dev and Prod | Only when the Excel feature is enabled | Rotate with the SFTP account |
| imageflow-google-sa | Drive migration JSON | GOOGLE_SERVICE_ACCOUNT_JSON | Off unless approved | No | Key rotation of the service account |
| imageflow-alert-webhook | Teams webhook | IMAGEFLOW_ALERT_WEBHOOK | Separate | No | Regenerate the webhook |
| imageflow-platform-audit | Hub ingest | PLATFORM_AUDIT_INGEST_SECRET | Off | No | Not used while Hub stays off |

No secret values are copied into this report.

## 11. Storage and file persistence

Uploads: yes. multer memory storage, 100 MB video cap and 25 MB image cap (server/routes.ts lines 181-187). The bytes are then stored in imageflow_upload_jobs.bytes (server/db.ts lines 64). Exports: the app reads xlsx. It does not generate PDFs in the files reviewed. Runtime paths: attached_assets for the Open Orders workbook (server/excelParser.ts lines 50-57 and server/sftpImport.ts lines 245-251). No Windows drive letters. No /app/config. /mnt/sage and /mnt/import are the remote SFTP directories, not mounts in this compose file (docker-compose.yml line 58). Sage file: required only for the work-order list. Persistent storage: the workbook is local disk and is lost on restart until SFTP runs again. Photo bytes in PostgreSQL and files in SharePoint survive. Multiple instances: the Excel cron takes advisory lock 874203201 (server/scheduler.ts line 7). The upload queue has locked_until. Inferred: two replicas can run if the lock works. Temporary SFTP files are the renamed workbook left in attached_assets. Recommendation detail is below.

Recommendation: **Code change required before the workbook must survive restarts. Azure Blob with the managed identity for that workbook. SharePoint remains the photo store. No file share..**

## 12. External dependencies

| Integration | Purpose | Host or endpoint | Port | Authentication | Secret | Network | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SharePoint / Graph | Photo and video storage | graph.microsoft.us and login.microsoftonline.us | 443 | App client secret or certificate | Yes | Outbound to Microsoft | server/sharepoint.ts:19-24 |
| SFTP Sage | Open Orders workbook | SFTP_HOST, compose default 192.2.150.2 | 22 | Password | Yes | Private path to the site | docker-compose.yml:50-58 |
| ACE SSO | Optional cookie login | sso.aceelectronics.com | 443 | Shared JWT secret | Yes | Outbound if SSO stays on | docker-compose.yml:18 |
| ACE Hub | Usage and audit post | PLATFORM_INGEST_URL | 443 | Ingest secret | Yes | Off for first deploy | server/activityAudit.ts:204 |
| Google Drive | Migration tool only | googleapis | 443 | Service account JSON | Yes | Off unless approved | server/googleDriveReader.ts:39 |
| Teams webhook | Upload alerts | IMAGEFLOW_ALERT_WEBHOOK | 443 | URL contains a secret | Yes | Optional | server/uploadMonitor.ts:33 |

## 13. Network requirements

Inbound: HTTPS to the App Service. Outbound: PostgreSQL 5432 on the private endpoint, Graph 443, and SFTP 22 only if the Excel feature is enabled. The SFTP host in compose is a private address. That path needs site connectivity. NEEDS CONFIRMATION for the VPN or hybrid design. Public Internet is required for Graph if SharePoint is enabled. No IP allowlist was found in code.

| Destination | Port | Why | Required |
| --- | --- | --- | --- |
| Azure PostgreSQL private endpoint | 5432 | DATABASE_URL | Required |
| graph.microsoft.us and login.microsoftonline.us | 443 | SharePoint uploads | Required when photos are enabled |
| SFTP host from SFTP_HOST | 22 | Sage workbook | Required only for that feature |
| sso.aceelectronics.com | 443 | Old SSO | Not needed after the header change |
| Hub URL | 443 | Audit post | Not needed for first deploy |

## 14. Certificates and HTTPS

The SharePoint client can load a PEM certificate and private key from base64 settings or file paths (server/sharepoint.ts lines 69-104). Those are client credentials, not the site TLS certificate. PostgreSQL can load PGSSLROOTCERT. A missing file does not stop startup (server/pgConfig.ts lines 160-166). The process does not terminate HTTPS. App Service can. No code path requires the DigiCert name in order to listen.

The default Azure hostname can be used for the first test. Confirmed: the listen call does not require a specific certificate file to open the port. A custom DigiCert name is an App Service setting. NEEDS CONFIRMATION for the certificate resource.

## 15. Logging, monitoring, and diagnostics

Logs are console.log lines, not a logging framework and not files. API responses are truncated into the log at 80 characters (server/index.ts lines 100-110). SFTP status logs password length and dollar count, not the password (server/index.ts lines 245-247 and server/sftpImport.ts lines 90-93). Database errors pass through redactConnectionSecrets (server/pgConfig.ts lines 298-301). There is no OpenTelemetry setup in the files reviewed.

Application Insights is Recommended, not present in the entry files reviewed. App Service log stream is Required for the first deploy. Retention is an Azure setting. NEEDS CONFIRMATION for the retention period.

## 16. Security review

| Severity | Finding | Evidence | Deployment impact | Remediation |
| --- | --- | --- | --- | --- |
| High | With ENABLE_SSO off, APIs run as a synthetic local-dev user | server/aceSso.ts:219-227 | A public Dev URL would be open | Keep the site private until the header check ships, and do not treat this image as authenticated |
| High | No reader for the App Service principal header | No match for X-MS-CLIENT-PRINCIPAL in server/ | Easy Auth would not sign anyone in | Add the reader before enabling Authentication |
| Medium | GET /health reports SFTP password length and dollar count | server/index.ts:46-61 | The health URL leaks password shape | Remove those fields before exposing /health beyond the probe |
| Medium | Static files send Access-Control-Allow-Origin * | server/index.ts:213 | Browser assets are world-readable from another origin | Drop the header on the App Service site |
| Medium | SharePoint and SFTP identifiers are committed in .env.example | .env.example lines 45-63 | Tenant and client ids are in git. Values are not repeated here. | Confirm they are the right app registration. Do not commit secrets beside them. |
| Low | trust proxy is not set | server/index.ts has no trust proxy | req.protocol can be http behind the proxy | Set trust proxy before relying on request URLs. APP_URL is the redirect source today. |
| Informational | replit.md says the image never runs npm ci | replit.md lines 13-14 versus Dockerfile lines 7-17 | An operator can build the wrong way | Treat Dockerfile as the source. replit.md is stale. |

## 17. Build and deployment procedure

Local validation: from the repository root run the test script named in package.json (npm test). A failing typecheck is called out in the container section when the image build skips it.
Local container build: docker build -t ace-image-organizer:&lt;IMAGE_TAG&gt; -f Dockerfile .
Local container test: docker run --rm -p 5000:5000 -e PORT=5000 -e NODE_ENV=production ace-image-organizer:&lt;IMAGE_TAG&gt; then open http://127.0.0.1:5000/health/live.
Azure Government login (CLI): az cloud set --name AzureUSGovernment then az login. Portal: https://portal.azure.us.
ACR login: az acr login --name &lt;ACR_NAME&gt;. The login server is &lt;ACR_LOGIN_SERVER&gt;. Do not invent the registry name. The planning name crace02 is a decision from the deployment notes, not a value stored as a registry login server in this repository. NEEDS CONFIRMATION.
Tag: docker tag ace-image-organizer:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/ace-image-organizer:&lt;IMAGE_TAG&gt;
Push: docker push &lt;ACR_LOGIN_SERVER&gt;/ace-image-organizer:&lt;IMAGE_TAG&gt;
App Service (Portal): App Services, the Linux container app, Deployment Center, set the image and tag. Configuration, General settings, Startup Command: node dist/index.js. Configuration, Application settings, add WEBSITES_PORT=5000.
Key Vault references: for each secret, the application setting value is @Microsoft.KeyVault(VaultName=&lt;VAULT&gt;;SecretName=&lt;secret&gt;). The app's managed identity needs Key Vault Secrets User on that vault.
Managed identity: Identity, System assigned, On. For PostgreSQL, DB_AUTH_MODE=azure-identity only where the code supports it (supported in server/pgConfig.ts).
Database: set the URL variable named in section 8. Do not put the password in the image.
Authentication: leave App Service Authentication off until the header reader described in section 7 is in the image. Portal: Authentication, Identity provider, Microsoft.
Health check: Monitoring, Health check, path /health/live.
Restart: Overview, Restart.
Smoke test: GET /health/live returns the response in section 6. Then exercise one signed-in read and one write from section 20.
Rollback: Deployment Center, pick the previous tag &lt;PREVIOUS_IMAGE_TAG&gt;, restart, and repeat the health check. Do not drop database objects as part of an image rollback.

## 18. Development settings

Proposed app name: app-ace-imageflow-dev. Image tag: ace-image-organizer:dev-&lt;git-sha&gt;. Database: imageflow on the Dev server. NEEDS CONFIRMATION that Fred created that database. Group: app-imageflow-dev. Easy Auth off. Key Vault: the Dev vault, references only. Storage: none for the first test. Logging: App Service filesystem or blob logs. Health: /health/live. Network: private PostgreSQL. Testers: NEEDS CONFIRMATION. Smoke: liveness 200, readiness 200 after db:deploy, photo upload returns the disabled integration response while SharePoint is off.

## 19. Production settings

Proposed app name: app-ace-imageflow-prod. Promote a numbered tag, not latest. Database: imageflow on the Production server, not the Dev database. Group: app-imageflow-prod. Easy Auth off until the header change is in that tag. Separate Key Vault. Blob container for the workbook only after the code change. Health: /health/live for liveness and /health/ready for the load balancer. One instance until the upload lock is tested. Backup: database backups are an Azure setting. NEEDS CONFIRMATION for the retention. Rollback is the previous image tag.

Do not copy Development secret values into Production. Use a separate vault and a separate database login.

## 20. Test plan

| Test | Steps | Expected result | Evidence to capture |
| --- | --- | --- | --- |
| Startup | Start the container with PORT=5000. | Process logs that it is listening. It does not exit. | Container log |
| Liveness | GET /health/live | HTTP 200 and JSON status ok | HTTP status and body |
| Readiness | GET /health/ready | HTTP 200 when the database and required imageflow_* objects exist, otherwise 503 | HTTP status and body, no connection string |
| Entra sign-in | With Easy Auth still off, confirm the current sign-in path in section 7. | Matches the code path. Easy Auth is not enabled on this image. | Screenshot of the sign-in result |
| Authorized user | After the header change, sign in as a member of the app group. | The app opens. | User and group id, no tokens |
| Unauthorized user | Sign in as an account outside the app group. | The app refuses the session. | HTTP status |
| Group membership | After the header change, compare a member and a non-member of the group in section 7. | Only the member is accepted. This image does not enforce those groups yet. | Two results, no tokens |
| Database connection | Open /health/ready where it exists, or the first database screen. | A connection succeeds without printing the URL. | Status code |
| Database read | Open a list that reads the database in section 8. | A row or a clear empty state. No password in the response. | Screen or JSON |
| Database write | Save one record the app is allowed to write, then refresh. | The row persists after refresh. | Record id |
| File upload | Use an upload screen only if section 11 says the app uploads files. Otherwise record not applicable. | The file is stored where section 11 says, or the feature is off. | Object id or a note that the feature is off |
| File download | Download or open a stored file only if section 11 names one. | The file opens, or the feature is off. | File name, no contents of a customer file |
| Persistent storage | Restart, then look for the files named in section 11. | Database and SharePoint objects remain. Local disk files do not, unless a durable store is configured. | Before and after |
| External integration | Leave every integration flag in section 12 off for the first pass. | The app stays up and does not call those hosts. | Log excerpt showing the flag is off |
| Email | Confirm the mail flag or mail secret is unset. | No message is sent. | Mailbox of a test recipient stays empty |
| Reports and exports | Open a report only if section 11 says the app generates one. | A file downloads, or the job is off. | File type, not business data |
| Browser | Load the home page in a current browser. | The page renders. The console shows no secret. | Screenshot |
| Logout | Sign out using the current method in section 7. | The session cookie is cleared, or sign-in is still the synthetic user described in section 7. | Cookie names only |
| Restart | Restart the app. | Listen returns. Durable data in section 11 is still there. | Before and after |
| Scale-out | Read the replica note in section 4 and section 11. | JobTrack and Inventory stay at one instance. Others stay at one until locks are tested. | Instance count |
| Logs | Read App Service log stream during the smoke test. | No password, token, or full connection string. | Redacted log excerpt |
| Error handling | Stop the database or use a wrong URL in a non-production slot. | The process stays up if section 4 says it listens first. Readiness is 503 where that route exists. | Log line and status |
| Production smoke | Repeat liveness, one read, and one write on the Production slot after promotion. | Same results as Dev, against the Production database only. | Time and status |



## 21. Rollback plan

Keep the previous tag in the registry. Point the app back at it and set RUN_STARTUP_DDL=false. db:deploy only adds tables and columns. There is no down migration in scripts/deploy-schema.ts (file header lines 1-6). Do not drop imageflow_* tables to roll back. Secrets stay in Key Vault. Confirm /health/live and /health/ready.

## 22. Azure administrator action items

| Action | Azure page or resource | Required information | Blocking | Verification |
| --- | --- | --- | --- | --- |
| Create the Linux container web app | App Service | Image name and port from section 6 | Blocking for deploy | App exists in AzureUSGovernment |
| Grant AcrPull to the app identity | Container registry, Access control | &lt;ACR_NAME&gt; | Blocking | The app can pull the tag |
| Private endpoint for PostgreSQL | PostgreSQL, Networking | Server name NEEDS CONFIRMATION | Blocking for a private database | App resolves the private host |
| Key Vault Secrets User | Key Vault, Access control | Secret names in section 10 | Blocking for secrets | A reference resolves at startup |
| Leave Easy Auth off | App Service, Authentication | Until section 7 code ships | Blocking if turned on early | Authentication blade shows off |
| Custom hostname and certificate | App Service, Custom domains | Name NEEDS CONFIRMATION | Non-blocking for first test | Default azurewebsites.us hostname answers |
| Create database imageflow | PostgreSQL | Name agreed in the decisions note. Not hard-coded. | Blocking for readiness | /health/ready returns 200 after db:deploy |
| Do not mount a Sage file share for the first boot | App Service, Path mappings | SFTP is optional | Non-blocking | App starts with ENABLE_EXCEL_SFTP_SYNC=false |

## 23. Application owner action items

- Confirm the Dev and Production hostnames. NEEDS CONFIRMATION.
- Collect SSO_JWT_SECRET from the password manager only if Dev will run with ENABLE_SSO=true. Do not generate a new value.
- Decide when SharePoint photo upload is in scope. Until then the flag stays false.
- Write the X-MS-CLIENT-PRINCIPAL reader before any go-live date.
- Acceptance: liveness and readiness pass, an unsigned user is not local-dev once sign-in is on, and a photo reaches SharePoint only after Graph is enabled.
- Production approval stays with Shivam after Dev testing.

## 24. Open questions

1. What is the Azure hostname for Dev and Production? Why: redirect URIs. Who: Azure administrator. Blocks Dev: no. Blocks Production: yes.

2. Is the SharePoint site the same GCC High site named in .env.example? Why: Graph permissions. Who: SharePoint owner. Blocks Dev: no, while the flag is off. Blocks Production photos: yes.

3. Which private path will replace SFTP to 192.2.150.2? Why: the work-order list. Who: network owner. Blocks Dev: no. Blocks the work-order feature: yes.

## 25. Final readiness checklist

Complete:
- Dockerfile runs as node and exposes a liveness check.
- Listen happens before background jobs.
- PostgreSQL TLS defaults are host-aware, and a missing CA file does not crash startup.

Required before Dev deployment:
- Push ace-image-organizer:&lt;IMAGE_TAG&gt; to the government registry.
- Create the database and run npm run db:deploy.
- Set ENABLE_SSO, ENABLE_SHAREPOINT, ENABLE_EXCEL_SFTP_SYNC, ENABLE_EXCEL_SFTP_CRON, and the Hub flags false.

Required before Dev testing:
- Private network path to PostgreSQL.
- A tester list. NEEDS CONFIRMATION.

Required before Production:
- Header-based sign-in in the image.
- Separate Production database, vault, and app registration.
- SharePoint or an approved substitute for photos.

Recommended after deployment:
- Application Insights.
- Remove password-shape fields from /health.
- Replace the local workbook with Blob or Graph.

## 26. Evidence appendix

| Finding | File | Line or range | What it proves |
| --- | --- | --- | --- |
| Listen port 5000 | server/index.ts | 233-239 | Process binds 0.0.0.0 |
| Health routes | server/health.ts | 95-102 | Liveness does not touch the database |
| SSO off by default | server/env.ts | 34-37 | Only an explicit true enables the cookie |
| Synthetic user | server/aceSso.ts | 219-227 | Missing cookie becomes local-dev |
| Graph hosts | server/sharepoint.ts | 19-24 | GCC High endpoints are hard-coded |
| SFTP local write | server/sftpImport.ts | 245-251 | Workbook is stored on local disk |
| Non-root image | Dockerfile | 21-27 | USER node and the health check |
| URL selection | server/pgConfig.ts | 52-63 | DATABASE_URL is the only URL |

Important files reviewed: Dockerfile, .dockerignore, docker-compose.yml, .env.example, package.json, server/index.ts, server/health.ts, server/aceSso.ts, server/pgConfig.ts, server/schemaBootstrap.ts, server/sharepoint.ts, server/sftpImport.ts, server/scheduler.ts, server/routes.ts, capacitor.config.ts, replit.md.

Obsolete or conflicting: replit.md still describes a deploy_vendor copy and says the Dockerfile never runs npm ci. The Dockerfile in the root runs npm ci. .github/workflows/vendor-freshness.yml lines 22-28 already branches on that.

Missing expected files: No migrations directory. Schema is applied by scripts/deploy-schema.ts. No Terraform or Bicep. No Application Insights package in the dependencies reviewed.

