# Estimate Pro Azure Government deployment assessment

Repository: ppatel-ace/EstimateFlow. Inspected branch or ref: local checkout /agent/repos/EstimateFlow on main lineage. Generated 15 December 2026, 1:36 PM America/New_York.

Status labels used below: Confirmed from code, Inferred from code, NEEDS CONFIRMATION.

## 1. Executive summary

**Readiness: Code changes required.**

Estimate Pro is the quoting and buy-list application. It owns the est_* tables in the shared job database. The container listens on 5000 as user node, with /health/live and /health/ready, and stores sessions in est_sessions. A fallback session secret is hard-coded when SESSION_SECRET is missing. Sign-in is the ace_sso cookie, not the App Service header. Buy-list sync is two HTTP endpoints that Hub calls today. Those must move to an Azure scheduled job later. PDF extraction shells out to Python.

Major blockers:
- server/index.ts line 71 uses a hard-coded fallback when SESSION_SECRET is unset. The value is not repeated here. Production must set a vault secret.
- No X-MS-CLIENT-PRINCIPAL reader.
- The image build skips tsc because the repository typecheck fails (Dockerfile lines 12-14).
- Buy-list cron is not inside the process as the primary clock. Something outside must call the two routes. That caller is not deployed yet.

Recommended next action: Deploy Dev with a real SESSION_SECRET, Easy Auth off, and buy-list jobs off. Do not rely on the fallback secret.

## 2. Application identity

- Confirmed name: Estimate Pro. Compose service estimatepro. package.json name rest-express.
- Purpose: Estimates, orders, and buy list. Confirmed by est_* tables and buy-list settings in compose.
- Repository: ppatel-ace/EstimateFlow
- Version: 1.0.0
- Owner: NEEDS CONFIRMATION
- Users: Estimators and sales. SSO cookie.
- URLs: SharePoint host default aceelectronics.sharepoint.us in compose lines 27-29.
- Existing host: Portainer. Host port 6075 production, 6076 staging. Container port 5000.

## 3. Technology stack

| Technology | Detected version | Purpose | Evidence |
| --- | --- | --- | --- |
| Node.js | 20 bookworm-slim | Runtime | Dockerfile lines 1 and 16 |
| Express and express-session | package.json | HTTP and sessions | server/index.ts |
| React | client build via script/build.ts | Browser | package.json build script |
| pg and @azure/identity | 4.13.0 | PostgreSQL token | package.json |
| Python pdfplumber | installed in /opt/venv | PO and BOM PDFs | Dockerfile lines 18-25 |
| connect-pg-simple | est_sessions | Sessions | server/index.ts lines 63-69 |
| Tests | tsx --test tests/unit | Unit | package.json test:unit |

## 4. Application architecture

server/index.ts creates the Express app, registers health before the session store, sets trust proxy, and uses est_sessions. Listen is after route registration. The port is opened before a blocking database wait was removed in the current index. Background buy-list work is triggered by authenticated cron routes, not by an always-on timer inside this file. PDF extraction runs python3 server/pdfExtractor.py. Static catalog files are copied from server/data and server/templates.

Request flow, confirmed pieces only:

Browser -> Express :5000 -> PostgreSQL est_* tables and ace_user_registry. Optional Graph calls for buy-list files. Entra is not on the request path.

## 5. Container assessment

Two-stage node:20-bookworm-slim. Builder npm ci and npm run build. Typecheck is intentionally not a gate (Dockerfile lines 12-14). Runtime installs python3 and pdfplumber, copies dist, server/data, server/templates, and server/pdfExtractor.py, chowns /app to node, USER node, EXPOSE 5000, HEALTHCHECK /health/live, CMD node --openssl-legacy-provider dist/index.cjs. Writes /app/attached_assets. Fits Linux App Service. The Python venv is root-installed and world-readable (chmod a+rX).

Image name to push: `estimatepro`. Dev tag convention: `estimatepro:dev-&lt;git-sha&gt;`. Production tag convention: `estimatepro:1.0.&lt;n&gt;` and never `latest`. Confirmed compose default, where one exists, is stated in the container notes. The registry login server is NEEDS CONFIRMATION.

Build: `docker build -t estimatepro:&lt;IMAGE_TAG&gt; -f Dockerfile .`

Tag: `docker tag estimatepro:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/estimatepro:&lt;IMAGE_TAG&gt;`

Push: `docker push &lt;ACR_LOGIN_SERVER&gt;/estimatepro:&lt;IMAGE_TAG&gt;`

## 6. Port and startup settings

The container command is the startup command in the table. The process serves HTTP. App Service terminates HTTPS.

| Setting | Value | Evidence |
| --- | --- | --- |
| Container port | 5000 | Dockerfile ENV PORT=5000 and compose ports 6075:5000 |
| WEBSITES_PORT | 5000 | App Service must be told the container port. Inferred from the listen port. |
| Startup command | node --openssl-legacy-provider dist/index.cjs | Dockerfile CMD line 56 |
| Health path | /health/live | server/index.ts lines 30-32 |
| Expected liveness | HTTP 200 and JSON status ok | server/index.ts lines 30-32 |
| Readiness | /health/ready: HTTP 200 when database, required objects, and est_sessions are ok, otherwise 503 | server/index.ts lines 34-46 |
| HTTPS | Terminated by App Service or the reverse proxy. The process listens on HTTP. | Container EXPOSE and listen host 0.0.0.0. |
| WebSockets | Not found in server/index.ts | No WebSocketServer in the entry file |
| Always On | Recommended. The process runs in-process jobs. | Section 4. |
| Worker count | One container process. Do not set a Node cluster. NEEDS CONFIRMATION only if a second replica is required. | No cluster module was found in the entry files reviewed. |

## 7. Authentication and authorization

Session cookie plus ace_sso JWT. verifyAceSsoToken is imported in server/index.ts. The session secret falls back to a hard-coded string when SESSION_SECRET is unset (line 71). COOKIE_SECURE defaults true in compose (line 18). trust proxy is 1 (line 50). SameSite is none when secure and lax otherwise (lines 74-78). There is no Easy Auth header reader. DEBUG_LOGIN defaults false (compose line 19).

Recommendation: **A. App Service authentication, after a code change.** The app already has its own session and a shared SSO cookie. Adding MSAL would be a third mechanism. Easy Auth should replace the cookie after the code reads the header. Until then use the existing cookie only inside a private network, with a real SESSION_SECRET.

Planned groups for this app: app-estimatepro-dev and app-estimatepro-prod. The code does not read those group names today. Code changes are required before Easy Auth can enforce them. Confirmed by the absence of X-MS-CLIENT-PRINCIPAL in the server tree reviewed, and by the cookie checks cited above.

Dev redirect, proposed: `https://&lt;APP&gt;.dev.azureapps.aceelectronics.com/.auth/login/aad/callback`. Production redirect, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/login/aad/callback`. Logout, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/logout`. Hostnames are NEEDS CONFIRMATION. The code today builds the SSO callback as APP_URL plus the path cited in the auth section, not an Easy Auth callback.

Graph permissions: only where section 12 shows a Graph call. Easy Auth itself needs the openid, profile, and email scopes plus the group claim. NEEDS CONFIRMATION for the exact group claim configuration in Entra.

## 8. Database assessment

PostgreSQL. DATABASE_URL is primary. JOBTRACK_DATABASE_URL and PRODUCTION_DATABASE_URL are fallbacks only when DATABASE_URL is unset (server/pgConfig.ts comments and resolve order). Database planning names: ace_jobtrack_db_staging then ace_jobtrack_db. The app owns est_* tables. It reads and writes ace_user_registry (server/routes.ts). It does not read jt_* or inv_*. Session pool max 10 (server/index.ts lines 21-25). createTableIfMissing follows startupDdlEnabled (line 68). Migrations: npm run db:migrate runs script/apply-migrations.ts. Startup DDL is not the normal production path (compose and docs). SSL and azure-identity are in server/pgConfig.ts.

Deployment rights: the migration command in this section may CREATE and ALTER. Run it as a deployer role, not as the runtime login, except where the section says the process itself migrates on startup.

Runtime rights: SELECT, INSERT, UPDATE, DELETE on the tables the app owns, plus the extra grants named in this section. No CREATE or DROP for the runtime login when startup DDL is off.

## 9. Environment variables

| Variable | Purpose | Required | Example format | Dev/Prod difference | Sensitive | Location | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PORT | Listen port | No | 5000 | Same | No | App Service setting | Dockerfile |
| DATABASE_URL | PostgreSQL | Yes | postgresql://user@host:5432/ace_jobtrack_db | Dev database name differs | Yes | Key Vault | compose line 13 |
| SESSION_SECRET | Session cookie | Yes | long random | Different | Yes | Key Vault | server/index.ts:71 |
| DB_AUTH_MODE | password or azure-identity | No | azure-identity | Same | No | App Service setting | server/pgConfig.ts:70 |
| PGSSLMODE | TLS | No | verify-full | verify-full on Azure | No | App Service setting | server/pgConfig.ts |
| SSO_JWT_SECRET | ace_sso | Until header change | existing | Remove later | Yes | Key Vault | server/aceSso.ts |
| PEPPER_SECRET | Password hashing | If used | existing | Copy | Yes | Key Vault | compose line 16 |
| O365_CLIENT_SECRET | Mail | No | secret | Off | Yes | Key Vault | compose line 22 |
| PLATFORM_CRON_SECRET | Buy-list cron routes | When jobs are enabled | secret | Different | Yes | Key Vault | buy-list route comments in prior deployment doc |
| DEBUG_LOGIN | Verbose login | No | false | Must stay false | No | App Service setting | compose line 19 |
| COOKIE_SECURE | Secure cookies | No | true | true | No | App Service setting | compose line 18 |

Values are formats, not live secrets. A complete extra list may exist in docker-compose environment keys cited in the evidence column.

## 10. Azure Key Vault secrets

| Secret name | Purpose | Code reference | Scope | Required before deploy | Rotation |
| --- | --- | --- | --- | --- | --- |
| estimatepro-session-secret | Sessions. Required because a fallback exists. | SESSION_SECRET | Separate | Yes | Rotating signs users out |
| estimatepro-database-url | PostgreSQL | DATABASE_URL | Separate | Yes until identity auth | Prefer no password in the URL |
| estimatepro-sso-jwt | ace_sso | SSO_JWT_SECRET | Until header change | Conditional | Remove later |
| estimatepro-pepper | Password pepper | PEPPER_SECRET | Copy | If the current system uses it | Do not generate |
| estimatepro-cron-secret | Buy-list HTTP jobs | PLATFORM_CRON_SECRET | Separate | No for first boot | Rotate with the scheduler |
| estimatepro-mail-secret | Microsoft 365 | O365_CLIENT_SECRET | Off | No | App registration |

No secret values are copied into this report.

## 11. Storage and file persistence

Order attachment bytes are stored in the database in the deployment notes (est_order_attachments). Catalog JSON and templates are copied into the image (Dockerfile COPY server/data and server/templates). attached_assets is created empty. PDF extraction is a local Python process, not a stored upload. No /mnt/sage mount in the compose lines reviewed. Restart keeps database rows and image-baked templates. It loses files written only under attached_assets.

Recommendation: **No persistent disk required for first boot. Buy-list files stay in SharePoint when that feature is enabled later..**

## 12. External dependencies

| Integration | Purpose | Host or endpoint | Port | Authentication | Secret | Network | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | est_* data | DATABASE_URL | 5432 | Password or Entra | Yes if password | Private | server/pgConfig.ts |
| SharePoint | Buy-list workbooks | aceelectronics.sharepoint.us | 443 | Graph app | Yes | Off until enabled | compose lines 27-37 |
| Microsoft 365 mail | Mail | smtp.office365.us default | 587 | Client secret | Yes | Off | compose line 24 |
| Python pdfplumber | Read PO and BOM PDFs | local process | none | None | No | In the image | Dockerfile lines 18-25 |
| ACE Hub cron | Buy-list sync | caller of the cron routes | 443 | PLATFORM_CRON_SECRET | Yes | Not deployed | runtime flags and routes |
| ACE SSO | Cookie | SSO secret | n/a | JWT | Yes | Until header change | server/aceSso.ts |

## 13. Network requirements

Inbound HTTPS. Outbound PostgreSQL. Graph and SMTP only when those flags are on. No on-premises mount was found in the compose service. Public Internet is required only for Graph or mail.

| Destination | Port | Why | Required |
| --- | --- | --- | --- |
| PostgreSQL | 5432 | Estimates and sessions | Required |
| graph.microsoft.us | 443 | Buy list | Not for first boot |
| smtp.office365.us | 587 | Mail | Not for first boot |

## 14. Certificates and HTTPS

No TLS listener in the process. Graph certificates would be app settings if used, same pattern as the other apps. PGSSLROOTCERT optional. App Service can terminate HTTPS. Default hostname is fine for the first test. NODE_OPTIONS includes the OpenSSL legacy provider for old keys (Dockerfile line 47).

The default Azure hostname can be used for the first test. Confirmed: the listen call does not require a specific certificate file to open the port. A custom DigiCert name is an App Service setting. NEEDS CONFIRMATION for the certificate resource.

## 15. Logging, monitoring, and diagnostics

Console logs. Readiness errors go through redactConnectionSecrets (server/index.ts lines 40-44). DEBUG_LOGIN must stay false. No Application Insights package was confirmed in the dependency slice reviewed. Session store prunes est_sessions every 15 minutes (server/index.ts line 69).

Application Insights is Recommended, not present in the entry files reviewed. App Service log stream is Required for the first deploy. Retention is an Azure setting. NEEDS CONFIRMATION for the retention period.

## 16. Security review

| Severity | Finding | Evidence | Deployment impact | Remediation |
| --- | --- | --- | --- | --- |
| Critical | Hard-coded session secret fallback | server/index.ts:71 | An unset setting signs every session with a known string | Require SESSION_SECRET. Remove the fallback in a later code change. Do not deploy without the vault value. |
| High | Typecheck is skipped in the image | Dockerfile lines 12-14 | The image can contain type errors | Track the tsc failures. Do not treat a green Docker build as a typecheck. |
| High | No header reader | No X-MS-CLIENT-PRINCIPAL in the auth path reviewed | Easy Auth will not map users | Ship the reader before go-live |
| Medium | Buy-list jobs have no in-platform scheduler yet | cron routes exist, Hub is not moving | The buy list will be stale | Leave the jobs off. Add an Azure scheduler later. |
| Low | OpenSSL legacy provider is always on | Dockerfile line 47 | Broader crypto compatibility than necessary | Keep it until PKCS#1 callers are gone |

## 17. Build and deployment procedure

Local validation: from the repository root run the test script named in package.json (npm run test:unit). A failing typecheck is called out in the container section when the image build skips it.
Local container build: docker build -t estimatepro:&lt;IMAGE_TAG&gt; -f Dockerfile .
Local container test: docker run --rm -p 5000:5000 -e PORT=5000 -e NODE_ENV=production estimatepro:&lt;IMAGE_TAG&gt; then open http://127.0.0.1:5000/health/live.
Azure Government login (CLI): az cloud set --name AzureUSGovernment then az login. Portal: https://portal.azure.us.
ACR login: az acr login --name &lt;ACR_NAME&gt;. The login server is &lt;ACR_LOGIN_SERVER&gt;. Do not invent the registry name. The planning name crace02 is a decision from the deployment notes, not a value stored as a registry login server in this repository. NEEDS CONFIRMATION.
Tag: docker tag estimatepro:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/estimatepro:&lt;IMAGE_TAG&gt;
Push: docker push &lt;ACR_LOGIN_SERVER&gt;/estimatepro:&lt;IMAGE_TAG&gt;
App Service (Portal): App Services, the Linux container app, Deployment Center, set the image and tag. Configuration, General settings, Startup Command: node --openssl-legacy-provider dist/index.cjs. Configuration, Application settings, add WEBSITES_PORT=5000.
Key Vault references: for each secret, the application setting value is @Microsoft.KeyVault(VaultName=&lt;VAULT&gt;;SecretName=&lt;secret&gt;). The app's managed identity needs Key Vault Secrets User on that vault.
Managed identity: Identity, System assigned, On. For PostgreSQL, DB_AUTH_MODE=azure-identity only where the code supports it (supported in server/pgConfig.ts).
Database: set the URL variable named in section 8. Do not put the password in the image.
Authentication: leave App Service Authentication off until the header reader described in section 7 is in the image. Portal: Authentication, Identity provider, Microsoft.
Health check: Monitoring, Health check, path /health/live.
Restart: Overview, Restart.
Smoke test: GET /health/live returns the response in section 6. Then exercise one signed-in read and one write from section 20.
Rollback: Deployment Center, pick the previous tag &lt;PREVIOUS_IMAGE_TAG&gt;, restart, and repeat the health check. Do not drop database objects as part of an image rollback.

## 18. Development settings

Proposed app app-ace-estimatepro-dev. Image estimatepro:dev-&lt;sha&gt;. Database ace_jobtrack_db_staging. Group app-estimatepro-dev. SESSION_SECRET from Key Vault. DEBUG_LOGIN=false. Easy Auth off. Buy-list flags off. Health /health/live.

## 19. Production settings

app-ace-estimatepro-prod. Numbered tag. Database ace_jobtrack_db. Separate session secret. Group app-estimatepro-prod. Same flags off. Scheduler for the two buy-list routes is a later change, with its own PLATFORM_CRON_SECRET.

Do not copy Development secret values into Production. Use a separate vault and a separate database login.

## 20. Test plan

| Test | Steps | Expected result | Evidence to capture |
| --- | --- | --- | --- |
| Startup | Start the container with PORT=5000. | Process logs that it is listening. It does not exit. | Container log |
| Liveness | GET /health/live | HTTP 200 and JSON status ok | HTTP status and body |
| Readiness | GET /health/ready | HTTP 200 when database, required objects, and est_sessions are ok, otherwise 503 | HTTP status and body, no connection string |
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

Previous tag. Leave est_* migrations applied. There is no automatic down migration. Confirm readiness still sees est_sessions. Do not reuse the Dev session secret.

## 22. Azure administrator action items

| Action | Azure page or resource | Required information | Blocking | Verification |
| --- | --- | --- | --- | --- |
| Set SESSION_SECRET from Key Vault | Configuration | No empty value | Blocking | The process does not use the fallback |
| Grants on est_* for this identity and no grants on jt_* or inv_* | PostgreSQL | Least privilege | Blocking | A quote opens. A job-timer table is denied. |
| Leave Easy Auth off | Authentication | Until the reader ships | Blocking if enabled | Blade shows off |
| Python runtime is inside the image | None | Do not add a second app | Non-blocking | A PDF extract route runs |

## 23. Application owner action items

- Put a new random SESSION_SECRET in the Dev vault. Do not use the source fallback.
- Copy PEPPER_SECRET only if the current database hashes depend on it.
- Keep buy-list sync off for the first test.
- Write the header reader.
- Acceptance: ready is 200, a session survives refresh, and DEBUG_LOGIN is false.

## 24. Open questions

1. Which of the two cron routes must run in Production, and how often? Why: Hub will not call them. Who: estimating lead. Blocks Dev boot: no. Blocks Production buy list: yes.

2. Does any estimator still use the local password login beside SSO? Why: DEBUG_LOGIN and PEPPER_SECRET. Who: Shivam. Blocks Dev: no.

## 25. Final readiness checklist

Complete:
- Container runs as node.
- Health routes exist.
- Sessions use est_sessions.
- Azure identity mode exists in pgConfig.

Required before Dev deployment:
- Push the image.
- db:migrate against the staging database.
- Set SESSION_SECRET.
- Set buy-list and mail flags false.

Required before Dev testing:
- An SSO test user, or a private-network cookie test.
- est_sessions present.

Required before Production:
- Header reader.
- Production secret and database.
- A scheduler design for buy list.

Recommended after deployment:
- Remove the session fallback.
- Fix tsc and make it a build gate.
- Application Insights.

## 26. Evidence appendix

| Finding | File | Line or range | What it proves |
| --- | --- | --- | --- |
| Health before session | server/index.ts | 30-50 | Liveness is registered first. trust proxy is 1. |
| Session fallback | server/index.ts | 63-71 | est_sessions and a hard-coded fallback secret |
| Port and user | Dockerfile | 39-56 | USER node, port 5000, legacy OpenSSL, health check |
| Typecheck skipped | Dockerfile | 12-14 | Image build does not run tsc |
| SharePoint defaults | docker-compose.yml | 24-37 | GCC High host names |
| DB auth mode | server/pgConfig.ts | 70-73 | password or azure-identity |

Important files reviewed: Dockerfile, docker-compose.yml, package.json, server/index.ts, server/pgConfig.ts, server/aceSso.ts, docs/azure-government-deployment.md.

Obsolete or conflicting: Any instruction that says to leave SESSION_SECRET empty. The fallback would become the signing key.

Missing expected files: No in-repo Azure scheduler for the buy-list routes. No Bicep. No header reader.

