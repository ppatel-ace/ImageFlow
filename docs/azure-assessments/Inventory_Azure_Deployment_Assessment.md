# Inventory Azure Government deployment assessment

Repository: ppatel-ace/inventory-vault. Inspected branch or ref: main, read through the GitHub API on 15 December 2026. A local clone was not authorized.. Generated 15 December 2026, 1:36 PM America/New_York.

Status labels used below: Confirmed from code, Inferred from code, NEEDS CONFIRMATION.

## 1. Executive summary

**Readiness: Code changes required.**

Inventory (LogiTrack) is the warehouse application: receive, kit, surplus, returns, search, and a buy log. It is Node.js and Express with a React client. Confirmed from docs/app-workflow.json and package.json scripts. The production image listens on 6090 as user node and has /health/live. Sign-in is still the ace_sso cookie plus a technician PIN. The process does not read the App Service principal header. It shares ace_jobtrack_db with JobTrack and Estimate Pro and reads five est_* tables. Sage workbooks are expected on /mnt/sage and /mnt/import.

Major blockers:
- Easy Auth cannot be enabled on the current image. SSO still uses SSO_JWT_SECRET and JWT_SSO_SECRET (docker-compose.yml environment list).
- COOKIE_SECURE defaults to false in docker-compose.yml.
- Sage files are bind-mounted from /mnt/sage and /mnt/import. Those paths are not available to App Service without a private path or a later Graph change.
- The running container must be rebuilt from main after the startup-schema fix. An older image exits when optional objects are missing. Confirmed by the merged change described in the repository deployment notes on main.

Recommended next action: Rebuild inventory-logitrack from main, push a numbered tag, and deploy Dev with Easy Auth off and import jobs off.

## 2. Application identity

- Confirmed name: Inventory, image inventory-logitrack, service logitrack. package.json name is rest-express.
- Business purpose: Warehouse inventory. Confirmed, docs/app-workflow.json description.
- Repository: ppatel-ace/inventory-vault
- Ref: main via GitHub contents API. Local git clone returned repository not found for this agent's credential.
- Version: package.json 1.0.0
- Owner: NEEDS CONFIRMATION
- Users: Warehouse technicians. PIN login is documented in docs/app-workflow.json authentication steps.
- URLs: SSO_LOGIN_URL default https://sso.aceelectronics.com in docker-compose.yml. APP_URL has no default.
- Existing host: Portainer. Host port default 6090.

## 3. Technology stack

| Technology | Detected version | Purpose | Evidence |
| --- | --- | --- | --- |
| Node.js | 20 bookworm-slim | Runtime | Dockerfile first stage |
| Express | 4.22.1 | HTTP API | package.json dependencies |
| React | 19.2.4 | Browser UI | package.json dependencies |
| Drizzle and pg | drizzle-orm 0.39.3, pg 8.20.0 | PostgreSQL | package.json |
| @azure/identity | 4.10.0 | PostgreSQL token | package.json |
| node-cron | 4.2.1 | Import and credit-card report | package.json and docs/azure-government-deployment.md |
| WebSocket ws | 8.19.0 | Buy log presence | package.json and docs/azure-government-deployment.md WebSocket section |
| Tests | tsx --test tests/unit | Unit tests | package.json test:unit |

## 4. Application architecture

The container command is node dist/index.cjs (Dockerfile CMD). Health is /health/live. Docs on main say both health routes are registered before session middleware and that a missing optional schema object is logged without process.exit. The buy log uses a WebSocket on /ws. Daily PO import and a monthly credit-card email are in-process cron jobs, off unless their flags are set. Confirmed from Dockerfile, package.json, docker-compose.yml, and docs/azure-government-deployment.md on main.

Request flow, confirmed pieces only:

Browser -> Express :6090 -> PostgreSQL ace_jobtrack_db. Optional paths: SFTP or /mnt/sage for Sage workbooks, Graph for item photos, WebSocket /ws for the buy log. Entra is not on the request path yet.

## 5. Container assessment

Multi-stage Dockerfile from node:20-bookworm-slim. Builder copies client, server, shared, and script, then npm run check and npm run build. Runtime installs production dependencies, copies dist, creates /tmp/logitrack-import, chowns /app and that directory to node, and sets USER node. EXPOSE 6090. HEALTHCHECK hits /health/live. Compose service logitrack, image default inventory-logitrack, port map HOST_PORT:PORT default 6090:6090. Volumes: /mnt/sage and /mnt/import read-only. The image is appropriate for Linux App Service. The mounts are not.

Image name to push: `inventory-logitrack`. Dev tag convention: `inventory-logitrack:dev-&lt;git-sha&gt;`. Production tag convention: `inventory-logitrack:1.0.&lt;n&gt;` and never `latest`. Confirmed compose default, where one exists, is stated in the container notes. The registry login server is NEEDS CONFIRMATION.

Build: `docker build -t inventory-logitrack:&lt;IMAGE_TAG&gt; -f Dockerfile .`

Tag: `docker tag inventory-logitrack:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/inventory-logitrack:&lt;IMAGE_TAG&gt;`

Push: `docker push &lt;ACR_LOGIN_SERVER&gt;/inventory-logitrack:&lt;IMAGE_TAG&gt;`

## 6. Port and startup settings

The container command is the startup command in the table. The process serves HTTP. App Service terminates HTTPS.

| Setting | Value | Evidence |
| --- | --- | --- |
| Container port | 6090 | Dockerfile ENV PORT=6090 and EXPOSE 6090; docker-compose.yml HOST_PORT and PORT defaults |
| WEBSITES_PORT | 6090 | App Service must be told the container port. Inferred from the listen port. |
| Startup command | node dist/index.cjs | Dockerfile CMD and package.json start script |
| Health path | /health/live | Dockerfile HEALTHCHECK and docs/azure-government-deployment.md health table on main |
| Expected liveness | HTTP 200 and JSON status ok | Dockerfile HEALTHCHECK and docs/azure-government-deployment.md health table on main |
| Readiness | /health/ready: HTTP 200 when required inv_* objects exist, otherwise 503. part_id and two optional indexes are not required. | docs/azure-government-deployment.md on main, readiness objects list |
| HTTPS | Terminated by App Service or the reverse proxy. The process listens on HTTP. | Container EXPOSE and listen host 0.0.0.0. |
| WebSockets | Required for the buy log. Path /ws. | docs/azure-government-deployment.md WebSocket section on main |
| Always On | Recommended. The process runs in-process jobs. | Section 4. |
| Worker count | One container process. Do not set a Node cluster. NEEDS CONFIRMATION only if a second replica is required. | No cluster module was found in the entry files reviewed. |

## 7. Authentication and authorization

Two methods. Technicians POST a PIN. Staff SSO uses the ace_sso cookie verified with SSO_JWT_SECRET, plus JWT_SSO_SECRET for a second check. Both names are in docker-compose.yml. SSO_LOGIN_URL defaults to https://sso.aceelectronics.com. No X-MS-CLIENT-PRINCIPAL reader was described in the deployment document or the server file list reviewed. Sessions use inv_user_sessions through connect-pg-simple. COOKIE_SECURE defaults false in compose.

Recommendation: **A. App Service authentication, after a code change.** The PIN stays inside the app for the technician identity. The tablet still needs an Entra session for Production NJ. That session has to be read from the platform header. This image does not do that.

Planned groups for this app: app-inventory-dev and app-inventory-prod. The code does not read those group names today. Code changes are required before Easy Auth can enforce them. Confirmed by the absence of X-MS-CLIENT-PRINCIPAL in the server tree reviewed, and by the cookie checks cited above.

Dev redirect, proposed: `https://&lt;APP&gt;.dev.azureapps.aceelectronics.com/.auth/login/aad/callback`. Production redirect, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/login/aad/callback`. Logout, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/logout`. Hostnames are NEEDS CONFIRMATION. The code today builds the SSO callback as APP_URL plus the path cited in the auth section, not an Easy Auth callback.

Graph permissions: only where section 12 shows a Graph call. Easy Auth itself needs the openid, profile, and email scopes plus the group claim. NEEDS CONFIRMATION for the exact group claim configuration in Entra.

## 8. Database assessment

PostgreSQL. URL order on main is JOBTRACK_DATABASE_URL, then PRODUCTION_DATABASE_URL, then DATABASE_URL (docs/azure-government-deployment.md). The planning database is ace_jobtrack_db_staging for Dev and ace_jobtrack_db for Production. Those names are the current live names in the JobTrack compose comments, not created by this image. Schema objects are inv_* in the current search path. The app also reads est_orders, est_order_line_items, est_estimation_sheets, and est_bom_items, and inserts and updates est_customers (server/storage.ts and server/routes.ts on main). It reads ace_user_registry and ace_technicians for login. Pool default max 25 (compose PG_POOL_MAX). Statement timeout default 30000 ms. Startup DDL is off in production unless RUN_STARTUP_DDL is true. npm run db:deploy applies CREATE and ALTER and does not DROP. pg_trgm is optional and only when ENABLE_PG_TRGM=true. Session table inv_user_sessions must already exist when startup DDL is off.

Deployment rights: the migration command in this section may CREATE and ALTER. Run it as a deployer role, not as the runtime login, except where the section says the process itself migrates on startup.

Runtime rights: SELECT, INSERT, UPDATE, DELETE on the tables the app owns, plus the extra grants named in this section. No CREATE or DROP for the runtime login when startup DDL is off.

## 9. Environment variables

| Variable | Purpose | Required | Example format | Dev/Prod difference | Sensitive | Location | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PORT | Listen port | No | 6090 | Same | No | App Service setting | Dockerfile ENV PORT |
| JOBTRACK_DATABASE_URL | First PostgreSQL URL | Yes, one of the three URLs | postgresql://user@host:5432/ace_jobtrack_db | Dev uses the staging database name | Yes | Key Vault | docs/azure-government-deployment.md URL order |
| DB_AUTH_MODE | password or azure-identity | No | azure-identity | Same mode | No | App Service setting | same document |
| PGSSLMODE | TLS | No | verify-full | verify-full on Azure hosts | No | App Service setting | same document |
| RUN_STARTUP_DDL | Schema changes at boot | No | false | false | No | App Service setting | same document |
| ENABLE_PG_TRGM | Trigram indexes | No | true only after the extension is allow-listed | Same | No | App Service setting | same document |
| SESSION_SECRET | Express session | Yes in production | long random | Different per environment | Yes | Key Vault | docker-compose.yml |
| PIN_PEPPER | PIN hash pepper | Yes if existing PINs use it | existing value | Copy, do not generate | Yes | Key Vault | docker-compose.yml |
| SSO_JWT_SECRET | ace_sso cookie | Until the header change | existing value | Remove after the change | Yes | Key Vault | docker-compose.yml |
| JWT_SSO_SECRET | Second SSO check | Until the header change | existing value | Remove after the change | Yes | Key Vault | docker-compose.yml |
| FIELD_ENCRYPTION_KEY | Registry name decryption | If names were encrypted | existing value | Copy, do not generate | Yes | Key Vault | docker-compose.yml |
| ENABLE_DAILY_IMPORT | PO history cron | No | false | Off for first deploy | No | App Service setting | deployment doc cron table |
| ENABLE_MONTHLY_CC_REPORT | Credit-card email | No | false | Off | No | App Service setting | deployment doc |
| SFTP_PASSWORD | Sage file fetch | No | secret | Off until the network path exists | Yes | Key Vault | docker-compose.yml |
| O365_CLIENT_SECRET | Mail | No | secret | Off | Yes | Key Vault | docker-compose.yml |
| AZURE_CLIENT_SECRET | SharePoint photos | No | secret | Off until photos are in scope | Yes | Key Vault | docker-compose.yml |

Values are formats, not live secrets. A complete extra list may exist in docker-compose environment keys cited in the evidence column.

## 10. Azure Key Vault secrets

| Secret name | Purpose | Code reference | Scope | Required before deploy | Rotation |
| --- | --- | --- | --- | --- | --- |
| inventory-database-url | PostgreSQL URL | JOBTRACK_DATABASE_URL | Dev and Prod differ | Yes | Prefer azure-identity and drop the password |
| inventory-session-secret | Session cookie | SESSION_SECRET | Separate | Yes | Rotate by signing users out |
| inventory-pin-pepper | Existing PIN hashes | PIN_PEPPER | Copy of the current value | Yes | A new value invalidates PINs |
| inventory-sso-jwt | ace_sso | SSO_JWT_SECRET | Until header change | Only while SSO is on | Remove later |
| inventory-jwt-sso | Second SSO secret | JWT_SSO_SECRET | Until header change | Only while SSO is on | Remove later |
| inventory-field-encryption-key | Encrypted registry names | FIELD_ENCRYPTION_KEY | Copy | If used on the current system | Cannot rotate without re-encrypting |
| inventory-sftp-password | Sage SFTP | SFTP_PASSWORD | Off initially | No | With the SFTP account |
| inventory-mail-secret | Microsoft 365 mail | O365_CLIENT_SECRET or MS365_CLIENT_SECRET | Off | No | App registration rotation |
| inventory-graph-secret | Item photos | AZURE_CLIENT_SECRET or certificate | Off until photos | No | Certificate expiry |

No secret values are copied into this report.

## 11. Storage and file persistence

The image does not bake uploads. SFTP downloads go to /tmp/logitrack-import, which is ephemeral. Sage workbooks are read from /mnt/sage (Open Order All Qty Only*.xlsx) and /mnt/import (POHist3Yr*.xlsx). Compose mounts those paths. Item photos go to SharePoint when that integration is on. Excel reports are generated in process. No /app/config in this compose file. Multiple instances are unsafe for the buy log because presence is in memory. The deployment doc says run one replica. Restart keeps database rows and SharePoint files. It loses /tmp and anything that existed only on the mount if the mount is absent.

Recommendation: **No persistent disk for first boot. Azure Blob or SharePoint through Graph later for Sage files. Code change required before those features. Do not mount a storage key..**

## 12. External dependencies

| Integration | Purpose | Host or endpoint | Port | Authentication | Secret | Network | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | System of record | Host inside the URL | 5432 | Password or Entra token | Yes if password mode | Private endpoint | pgConfig URL order in the deployment doc |
| SFTP and file mounts | Sage workbooks | /mnt/sage and /mnt/import | 22 for SFTP | SFTP password | Yes | Site network | docker-compose.yml volumes |
| Microsoft Graph | Item photos | graph.microsoft.us default | 443 | App secret or certificate | Yes | Outbound 443 | compose AZURE_GRAPH_BASE_URL default |
| Microsoft 365 mail | Reports | O365_SMTP_HOST | 587 NEEDS CONFIRMATION | Client secret | Yes | Outbound | compose O365_SMTP_PORT |
| ACE SSO | Staff login | sso.aceelectronics.com | 443 | JWT secret | Yes | Until header change | compose SSO_LOGIN_URL |
| WebSocket | Buy log | same host /ws | 443 | Session cookie | No extra | Inbound upgrade | deployment doc |
| Google Drive connector | Report filter | Replit connector host | 443 | Replit identity | Not available in Azure | Off | deployment doc Google Drive section |

## 13. Network requirements

Inbound HTTPS and WebSocket upgrade on /ws. Outbound PostgreSQL 5432, Graph 443 when photos or mail tokens are used, and a site path for Sage. Public Internet is required for Graph and mail. The LAN mounts require hybrid connectivity. NEEDS CONFIRMATION which team provides it.

| Destination | Port | Why | Required |
| --- | --- | --- | --- |
| PostgreSQL | 5432 | Application data | Required |
| graph.microsoft.us | 443 | Photos and mail tokens | Required only when those features are on |
| Site SFTP or file server | 22 or 445 | Sage workbooks | Not required for first boot |
| sso.aceelectronics.com | 443 | Old SSO | Not required after the header change |

## 14. Certificates and HTTPS

Optional client certificate for Graph (AZURE_CLIENT_CERT_PEM_BASE64 and the key). Optional PGSSLROOTCERT for a private database CA. The process does not serve TLS. App Service terminates HTTPS. The default azurewebsites.us hostname is enough for the first probe.

The default Azure hostname can be used for the first test. Confirmed: the listen call does not require a specific certificate file to open the port. A custom DigiCert name is an App Service setting. NEEDS CONFIRMATION for the certificate resource.

## 15. Logging, monitoring, and diagnostics

Console logs. The deployment doc says database errors are redacted and health JSON does not include a connection string. No Application Insights package was in the package.json dependency list reviewed. Cron lines include the job name and runtime. One replica is the supported shape.

Application Insights is Recommended, not present in the entry files reviewed. App Service log stream is Required for the first deploy. Retention is an Azure setting. NEEDS CONFIRMATION for the retention period.

## 16. Security review

| Severity | Finding | Evidence | Deployment impact | Remediation |
| --- | --- | --- | --- | --- |
| High | COOKIE_SECURE defaults false | docker-compose.yml environment COOKIE_SECURE | Session cookies can be sent on HTTP | Set true behind App Service HTTPS |
| High | No App Service principal header reader | Not in the server list or deployment doc | Easy Auth will not authorize users | Add it before go-live |
| Medium | In-memory WebSocket presence | deployment doc replica warning | A second instance splits the buy log | Keep one instance |
| Medium | Google Drive path depends on Replit connector variables | deployment doc | Those variables do not exist in Azure Government | Leave ENABLE_GOOGLE_DRIVE false |
| Low | Compose repeats COOKIE_SECURE | docker-compose.yml | Operators can set it twice | Keep one setting |
| Informational | This agent could not git-clone the private repo | git clone returned not found | Line numbers for server files are from the GitHub API copies and the deployment doc | Treat server line cites as the main branch content reviewed on 15 December 2026 |

## 17. Build and deployment procedure

Local validation: from the repository root run the test script named in package.json (npm run test:unit). A failing typecheck is called out in the container section when the image build skips it.
Local container build: docker build -t inventory-logitrack:&lt;IMAGE_TAG&gt; -f Dockerfile .
Local container test: docker run --rm -p 6090:6090 -e PORT=6090 -e NODE_ENV=production inventory-logitrack:&lt;IMAGE_TAG&gt; then open http://127.0.0.1:6090/health/live.
Azure Government login (CLI): az cloud set --name AzureUSGovernment then az login. Portal: https://portal.azure.us.
ACR login: az acr login --name &lt;ACR_NAME&gt;. The login server is &lt;ACR_LOGIN_SERVER&gt;. Do not invent the registry name. The planning name crace02 is a decision from the deployment notes, not a value stored as a registry login server in this repository. NEEDS CONFIRMATION.
Tag: docker tag inventory-logitrack:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/inventory-logitrack:&lt;IMAGE_TAG&gt;
Push: docker push &lt;ACR_LOGIN_SERVER&gt;/inventory-logitrack:&lt;IMAGE_TAG&gt;
App Service (Portal): App Services, the Linux container app, Deployment Center, set the image and tag. Configuration, General settings, Startup Command: node dist/index.cjs. Configuration, Application settings, add WEBSITES_PORT=6090.
Key Vault references: for each secret, the application setting value is @Microsoft.KeyVault(VaultName=&lt;VAULT&gt;;SecretName=&lt;secret&gt;). The app's managed identity needs Key Vault Secrets User on that vault.
Managed identity: Identity, System assigned, On. For PostgreSQL, DB_AUTH_MODE=azure-identity only where the code supports it (supported. docs/azure-government-deployment.md DB_AUTH_MODE section on main).
Database: set the URL variable named in section 8. Do not put the password in the image.
Authentication: leave App Service Authentication off until the header reader described in section 7 is in the image. Portal: Authentication, Identity provider, Microsoft.
Health check: Monitoring, Health check, path /health/live.
Restart: Overview, Restart.
Smoke test: GET /health/live returns the response in section 6. Then exercise one signed-in read and one write from section 20.
Rollback: Deployment Center, pick the previous tag &lt;PREVIOUS_IMAGE_TAG&gt;, restart, and repeat the health check. Do not drop database objects as part of an image rollback.

## 18. Development settings

Proposed name app-ace-inventory-dev. Tag inventory-logitrack:dev-&lt;sha&gt;. Database ace_jobtrack_db_staging. Group app-inventory-dev. Easy Auth off. WEBSITES_PORT=6090. Web sockets on. One instance. ENABLE_DAILY_IMPORT and ENABLE_MONTHLY_CC_REPORT false. ENABLE_PG_TRGM true only after the extension is allowed. Health /health/live.

## 19. Production settings

Proposed name app-ace-inventory-prod. Numbered tag from the Dev image. Database ace_jobtrack_db. Group app-inventory-prod. Separate pepper copy from the password manager, not a new pepper. Production NJ in the prod group. One instance. Same flags off. Rollback to the previous tag.

Do not copy Development secret values into Production. Use a separate vault and a separate database login.

## 20. Test plan

| Test | Steps | Expected result | Evidence to capture |
| --- | --- | --- | --- |
| Startup | Start the container with PORT=6090. | Process logs that it is listening. It does not exit. | Container log |
| Liveness | GET /health/live | HTTP 200 and JSON status ok | HTTP status and body |
| Readiness | GET /health/ready | HTTP 200 when required inv_* objects exist, otherwise 503. part_id and two optional indexes are not required. | HTTP status and body, no connection string |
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

Deploy the previous tag with RUN_STARTUP_DDL=false. db:deploy does not drop objects. Do not delete inv_* data. Confirm /health/live and /health/ready. The buy log needs one instance after rollback.

## 22. Azure administrator action items

| Action | Azure page or resource | Required information | Blocking | Verification |
| --- | --- | --- | --- | --- |
| Create the web app on port 6090 | App Service | Image inventory-logitrack | Blocking | WEBSITES_PORT=6090 and /health/live returns 200 |
| Turn on Web sockets | App Service, Configuration, General settings | Path /ws | Blocking for the buy log | A browser opens wss on /ws |
| PostgreSQL grants | PostgreSQL | SELECT on four est_* tables, INSERT and UPDATE on est_customers, SELECT on the registry | Blocking for those screens | A search and a customer edit succeed |
| Leave Easy Auth off | Authentication | Until the header change | Blocking if enabled early | Blade shows off |
| Do not attach the Sage mounts for first boot | Path mappings | Flags off | Non-blocking | Process stays up without /mnt/sage |

## 23. Application owner action items

- Rebuild and redeploy the container from main. The image that was crash-looping is not this code.
- Copy PIN_PEPPER and FIELD_ENCRYPTION_KEY from the password manager. Do not generate new values.
- Add the header reader and keep the PIN as the technician record.
- Confirm one instance is acceptable for the buy log.
- Acceptance: ready returns 200, a PIN still identifies the technician, and an account outside app-inventory-dev cannot use the app once sign-in is on.

## 24. Open questions

1. Is JOBTRACK_DATABASE_URL the variable Dev will set, or DATABASE_URL? Why: the code prefers JOBTRACK_DATABASE_URL. Who: the person who writes App Service settings. Blocks Dev: yes, if the wrong name is set and the others are empty.

2. When is the Sage path required? Why: mounts do not exist in App Service. Who: warehouse lead. Blocks Dev boot: no. Blocks receiving against open orders: yes.

## 25. Final readiness checklist

Complete:
- Image runs as node, opens 6090, and has a liveness check.
- Managed-identity database mode exists in the deployment document on main.
- Optional schema objects no longer stop the process.

Required before Dev deployment:
- Push the tag.
- Run npm run db:deploy against the staging database.
- Set job and Graph flags false. Set COOKIE_SECURE=true.

Required before Dev testing:
- Registry tables present.
- A PIN copied from the current system.
- One tester in the future app group, even though the group is not enforced yet.

Required before Production:
- Header reader shipped.
- Production database and a separate vault.
- Production NJ in app-inventory-prod.

Recommended after deployment:
- Application Insights.
- Graph reader for Sage files.
- Second-instance design for the buy log if scale-out is required.

## 26. Evidence appendix

| Finding | File | Line or range | What it proves |
| --- | --- | --- | --- |
| Port 6090 and non-root user | Dockerfile | ENV PORT, USER node, EXPOSE, CMD | Linux App Service shape |
| Image name | docker-compose.yml | service logitrack image default | inventory-logitrack |
| Sage mounts | docker-compose.yml | volumes | /mnt/sage and /mnt/import |
| Cookie default | docker-compose.yml | COOKIE_SECURE | Defaults false |
| est_* access | server/storage.ts and server/routes.ts | SQL strings on main | Read four tables, write est_customers |
| Health and schema | docs/azure-government-deployment.md | health and readiness sections | Liveness versus readiness |

Important files reviewed: Dockerfile, docker-compose.yml, package.json, docs/azure-government-deployment.md, docs/app-workflow.json, server/storage.ts, server/routes.ts. Retrieved from GitHub main.

Obsolete or conflicting: docs/app-workflow.json still describes PIN login as the only flow and does not mention Easy Auth. The deployment doc is newer.

Missing expected files: No .env.example was in the repository root listing. No Bicep. This agent could not clone the git repository with its credential.

