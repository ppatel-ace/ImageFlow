# JobTrack Azure Government deployment assessment

Repository: ppatel-ace/JobTrack-21. Inspected branch or ref: local checkout /agent/repos/JobTrack-21. Generated 15 December 2026, 1:36 PM America/New_York.

Status labels used below: Confirmed from code, Inferred from code, NEEDS CONFIRMATION.

## 1. Executive summary

**Readiness: Code changes required.**

JobTrack is the shop-floor and office system for work orders, timers, quality, and reporting. The production container is built from Dockerfile.api, not the root Dockerfile. It listens on 5000 as user node, serves /health/live and /health/ready, and attaches a WebSocket at /ws. Sign-in is the ace_sso cookie plus the technician PIN. The header reader is not in the code. Floor plans and the vendor scorecard are files on local or mounted disks. The app reads Estimate Pro tables est_orders and est_order_line_items.

Major blockers:
- No X-MS-CLIENT-PRINCIPAL reader. SSO still depends on SSO_JWT_SECRET and JWT_SSO_SECRET.
- Floor plans are written under /app/uploads/floor-plans (Dockerfile.api creates the directory). A restart without durable storage loses new drawings.
- Vendor scorecard and shipped-items files are under CONFIG_PATH /app/config, which compose expects from a host folder.
- The root Dockerfile is not the image compose builds. Using it would ship the wrong artifact.

Recommended next action: Build Dockerfile.api, tag jobtrack:&lt;IMAGE_TAG&gt;, deploy Dev with cron and outbound mail off, and leave Easy Auth off.

## 2. Application identity

- Confirmed name: JobTrack. Compose service ace-api. Container default ace-production-api. Image name is not pinned in compose. Proposed image name jobtrack.
- Purpose: Shop-floor timekeeping, work orders, quality, and office tools. Confirmed by server modules and docs/jobtrack-app-workflow.md.
- Repository: ppatel-ace/JobTrack-21
- Version: package.json 1.0.0
- Owner: NEEDS CONFIRMATION
- Users: Technicians on tablets and office staff. PIN plus SSO.
- URLs: NEEDS CONFIRMATION inside App Service. Historical host comments use jobtrack.aceelectronics.com in the wider notes, not as a constant verified in the first 80 compose lines.
- Existing host: Portainer. Host port 6080 production, 6081 staging, 6082 QA. Comments in docker-compose.yml lines 6-11.

## 3. Technology stack

| Technology | Detected version | Purpose | Evidence |
| --- | --- | --- | --- |
| Node.js | 20 alpine | Runtime | Dockerfile.api lines 4 and 20 |
| Express | in package.json dependencies | HTTP | package.json |
| React and Vite | build script | Browser | package.json scripts.build |
| pg and @azure/identity | identity 4.13.0 | PostgreSQL and token | package.json |
| @azure/msal-node | 3.8.9 | Present as a dependency | package.json line 21. Use is not the request sign-in path. |
| node tests | many scripts/test-*.ts | Regression | package.json test script |
| poppler-utils | apk in the runtime image | PDF text | Dockerfile.api line 24 |

## 4. Application architecture

server/index.ts sets trust proxy (line 33), registers health, and listens (line 426). When RUN_STARTUP_DDL is false it skips CREATE and ALTER (line 465). A WebSocketServer is attached at /ws (server/websocket.ts line 18). Floor data is stored in jt_* tables. Order numbers are merged from Sage files and from est_orders plus est_order_line_items (docs/jobtrack-app-workflow.md and server/orders.ts). Cron jobs are in process and should be flagged off for the first Azure deploy.

Request flow, confirmed pieces only:

Browser or tablet -> Express :5000 -> PostgreSQL. WebSocket /ws on the same server. Optional file reads from /app/config and /mnt/sage. Entra is not on the request path.

## 5. Container assessment

Compose builds dockerfile Dockerfile.api (docker-compose.yml lines 56-58). Multi-stage node:20-alpine. Builder npm ci and npm run build. Runtime installs poppler-utils, copies dist and node_modules, creates /app/uploads/floor-plans, chowns to node, USER node, EXPOSE 5000, HEALTHCHECK /health/live, CMD node dist/index.js. Memory limit default 2g and 2 CPUs in compose. The root Dockerfile is documented in Dockerfile.api lines 1-2 as an older full-stack variant and is not the compose target. The image fits Linux App Service. It writes /app/uploads and reads CONFIG_PATH.

Image name to push: `jobtrack`. Dev tag convention: `jobtrack:dev-&lt;git-sha&gt;`. Production tag convention: `jobtrack:1.0.&lt;n&gt;` and never `latest`. Confirmed compose default, where one exists, is stated in the container notes. The registry login server is NEEDS CONFIRMATION.

Build: `docker build -t jobtrack:&lt;IMAGE_TAG&gt; -f Dockerfile.api .`

Tag: `docker tag jobtrack:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/jobtrack:&lt;IMAGE_TAG&gt;`

Push: `docker push &lt;ACR_LOGIN_SERVER&gt;/jobtrack:&lt;IMAGE_TAG&gt;`

## 6. Port and startup settings

The container command is the startup command in the table. The process serves HTTP. App Service terminates HTTPS.

| Setting | Value | Evidence |
| --- | --- | --- |
| Container port | 5000 | Dockerfile.api ENV PORT and compose ports 6080:5000 |
| WEBSITES_PORT | 5000 | App Service must be told the container port. Inferred from the listen port. |
| Startup command | node dist/index.js | Dockerfile.api CMD |
| Health path | /health/live | server/health.ts lines 6-8 |
| Expected liveness | HTTP 200 and JSON status ok | server/health.ts lines 6-8 |
| Readiness | /health/ready: HTTP 200 when the database and required jt_* objects are visible, otherwise 503 | server/health.ts lines 10-14 and docs/azure-government-deployment.md |
| HTTPS | Terminated by App Service or the reverse proxy. The process listens on HTTP. | Container EXPOSE and listen host 0.0.0.0. |
| WebSockets | Yes. Path /ws. | server/websocket.ts line 18 |
| Always On | Recommended. The process runs in-process jobs. | Section 4. |
| Worker count | One container process. Do not set a Node cluster. NEEDS CONFIRMATION only if a second replica is required. | No cluster module was found in the entry files reviewed. |

## 7. Authentication and authorization

ace_sso cookie plus technician PIN. server/aceSso.ts defines the JWT payload with sub, email, name, employeeId, groups, and apps. JobTrack refreshes that token from ace_user_registry and sso_users (server/effectiveAccess.ts). trust proxy is 1 (server/index.ts line 33). There is no X-MS-CLIENT-PRINCIPAL read in the files searched. MSAL is a dependency but the live sign-in path reviewed is the cookie. Groups in the token are not the new app-jobtrack-dev group ids.

Recommendation: **A. App Service authentication, after a code change.** Tablets will be Entra-joined as Production NJ, and the PIN remains the technician record. The platform header has to replace the cookie. The current image will ignore that header.

Planned groups for this app: app-jobtrack-dev and app-jobtrack-prod. The code does not read those group names today. Code changes are required before Easy Auth can enforce them. Confirmed by the absence of X-MS-CLIENT-PRINCIPAL in the server tree reviewed, and by the cookie checks cited above.

Dev redirect, proposed: `https://&lt;APP&gt;.dev.azureapps.aceelectronics.com/.auth/login/aad/callback`. Production redirect, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/login/aad/callback`. Logout, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/logout`. Hostnames are NEEDS CONFIRMATION. The code today builds the SSO callback as APP_URL plus the path cited in the auth section, not an Easy Auth callback.

Graph permissions: only where section 12 shows a Graph call. Easy Auth itself needs the openid, profile, and email scopes plus the group claim. NEEDS CONFIRMATION for the exact group claim configuration in Entra.

## 8. Database assessment

PostgreSQL. Compose comments name ace_jobtrack_db_staging as the live database people use today and ace_jobtrack_db_qa as an E2E clone (docker-compose.yml lines 12-13). Production planning name ace_jobtrack_db is the agreed target, not a string the server requires. Tables the app owns are jt_*. It also uses ace_user_registry, ace_technicians, and ace_technician_aliases. It reads est_orders and est_order_line_items (server/orders.ts). Startup DDL defaults off in production (server/schemaGate.ts and server/index.ts line 465). npm run db:deploy applies schema. pg_trgm is not required for readiness. Session table is part of readiness (docs cite jt_admin_sessions). SSL and azure-identity match the shared pgConfig pattern (server/pgConfig.ts lines 104-106).

Deployment rights: the migration command in this section may CREATE and ALTER. Run it as a deployer role, not as the runtime login, except where the section says the process itself migrates on startup.

Runtime rights: SELECT, INSERT, UPDATE, DELETE on the tables the app owns, plus the extra grants named in this section. No CREATE or DROP for the runtime login when startup DDL is off.

## 9. Environment variables

| Variable | Purpose | Required | Example format | Dev/Prod difference | Sensitive | Location | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PORT | Listen port | No | 5000 | Same | No | App Service setting | Dockerfile.api |
| DATABASE_URL | PostgreSQL | Yes | postgresql://user@host:5432/ace_jobtrack_db | Dev uses ace_jobtrack_db_staging | Yes | Key Vault | docker-compose.yml comments |
| DB_AUTH_MODE | password or azure-identity | No | azure-identity | Same | No | App Service setting | server/pgConfig.ts:104 |
| PGSSLMODE | TLS | No | verify-full | verify-full on Azure | No | App Service setting | docs/azure-government-deployment.md |
| RUN_STARTUP_DDL | Boot DDL | No | false | false | No | App Service setting | server/index.ts:465 |
| SESSION_SECRET | Sessions | Yes | long random | Different | Yes | Key Vault | compose comments |
| PIN_PEPPER | PIN hashes | Yes | existing value | Copy | Yes | Key Vault | compose comments lines 22 |
| SSO_JWT_SECRET | ace_sso | Until header change | existing | Remove later | Yes | Key Vault | docs env table |
| JWT_SSO_SECRET | Second SSO check | Until header change | existing | Remove later | Yes | Key Vault | docs env table |
| FIELD_ENCRYPTION_KEY | Encrypted fields | If used | existing | Copy | Yes | Key Vault | compose notes |
| CONFIG_PATH | Scorecard and config dir | For those features | /app/config | Empty is fine for first boot | No | Not a file share of secrets | compose line 77 |
| ENABLE_EMAIL | Outbound mail | No | false | Off | No | App Service setting | compose comment lines 41-44 |
| ENABLE_SALESFORCE | Salesforce | No | false | Off. Salesforce is leaving. | No | App Service setting | compose comments |
| JOBTRACK_GITHUB_TOKEN | Promotion workflow | No | token | Must stay unset in Azure | Yes | Not recommended | compose comments lines 34-36 |

Values are formats, not live secrets. A complete extra list may exist in docker-compose environment keys cited in the evidence column.

## 10. Azure Key Vault secrets

| Secret name | Purpose | Code reference | Scope | Required before deploy | Rotation |
| --- | --- | --- | --- | --- | --- |
| jobtrack-database-url | PostgreSQL URL | DATABASE_URL | Separate | Yes until azure-identity | Drop the password when identity works |
| jobtrack-session-secret | Sessions | SESSION_SECRET | Separate | Yes | Rotating signs users out |
| jobtrack-pin-pepper | PINs | PIN_PEPPER | Copy of current | Yes | Do not generate |
| jobtrack-sso-jwt | Cookie | SSO_JWT_SECRET | Until header change | Conditional | Remove later |
| jobtrack-jwt-sso | Second secret | JWT_SSO_SECRET | Until header change | Conditional | Remove later |
| jobtrack-field-encryption-key | Field encryption | FIELD_ENCRYPTION_KEY | Copy | If the current system uses it | Re-encrypt to rotate |
| jobtrack-mail-secret | Microsoft 365 | MS365_CLIENT_SECRET | Off | No | App registration |

No secret values are copied into this report.

## 11. Storage and file persistence

Floor plans: /app/uploads/floor-plans, created in the image and written at runtime. Vendor scorecard: /app/config/vendor-scorecard/VendorScoreCard1.xlsx (compose comments lines 19-21). container.env and github-promotion.json in that folder are secrets and must not be a file share. Sage open-order workbook is read from a mount in the current design. Multiple instances: WebSocket and in-memory caches mean one instance. Restart loses floor plans and scorecard edits that lived only on local disk.

Recommendation: **Code change required for floor plans (Blob with managed identity). Scorecard file is a Sage-style workbook and belongs with the SharePoint decision later. No mounted share..**

## 12. External dependencies

| Integration | Purpose | Host or endpoint | Port | Authentication | Secret | Network | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | System of record | DATABASE_URL host | 5432 | Password or Entra | Yes if password | Private | server/pgConfig.ts |
| Estimate Pro tables | Work order headers | same database | 5432 | Database login | No extra | Private | server/orders.ts |
| Sage files | Open orders and scorecard | /mnt/sage and /app/config | file | Mount | No | Site path | compose comments |
| Microsoft 365 mail | Notifications | MS365 settings | 587 | Client secret | Yes | Off | compose comments lines 27-31 |
| Salesforce | Being replaced | ENABLE_SALESFORCE | 443 | Tokens | Yes | Off | compose comments |
| WebSocket | Live screens | /ws | 443 | Cookie | No | Inbound | server/websocket.ts:18 |
| GitHub promotion | Auto-merge | github.com | 443 | PAT | Yes | Must stay off inside the boundary | compose lines 33-36 |

## 13. Network requirements

Inbound HTTPS and WebSocket. Outbound PostgreSQL. Mail and Salesforce stay off, so those destinations are not required for first boot. GitHub must not be reached from Production. Sage files need a later private path. NEEDS CONFIRMATION for that path.

| Destination | Port | Why | Required |
| --- | --- | --- | --- |
| PostgreSQL | 5432 | All shop data | Required |
| Microsoft 365 | 443 or 587 | Mail | Not for first boot |
| Salesforce | 443 | CRM | Not needed. Flag off. |
| github.com | 443 | Promotion bot | Not allowed from this environment |
| Site file server | 445 or 22 | Sage and scorecard | Not for first boot |

## 14. Certificates and HTTPS

No site certificate is loaded by the Node process in Dockerfile.api. PGSSLROOTCERT is optional for the database. App Service terminates HTTPS. poppler-utils is a package, not a certificate. The default hostname is valid for the first probe.

The default Azure hostname can be used for the first test. Confirmed: the listen call does not require a specific certificate file to open the port. A custom DigiCert name is an App Service setting. NEEDS CONFIRMATION for the certificate resource.

## 15. Logging, monitoring, and diagnostics

Console logging. Health JSON is designed not to include a connection string (docs smoke test). No OpenTelemetry in the entry file. Cron and email flags must be off so Dev does not send Production mail. JOBTRACK_SCHEDULED_EMAILS=false is called out in compose comments lines 9-10.

Application Insights is Recommended, not present in the entry files reviewed. App Service log stream is Required for the first deploy. Retention is an Azure setting. NEEDS CONFIRMATION for the retention period.

## 16. Security review

| Severity | Finding | Evidence | Deployment impact | Remediation |
| --- | --- | --- | --- | --- |
| High | Two Dockerfiles | Dockerfile.api lines 1-2 | Building the root file ships the wrong image | Build only Dockerfile.api |
| High | Sign-in header is not read | No X-MS-CLIENT-PRINCIPAL in the search | Easy Auth will fail closed or be ignored | Ship the reader first |
| High | GitHub token path | compose comments lines 33-39 | A PAT inside Azure Government is out of policy for this plan | Leave JOBTRACK_GITHUB_TOKEN unset and do not mount github-promotion.json |
| Medium | Floor plans and scorecard are local files | Dockerfile.api mkdir and compose CONFIG_PATH | Restart loses them | Do not enable those screens until Blob or SharePoint is ready |
| Medium | MSAL package is present while sign-in is the cookie | package.json | An operator might configure the wrong mode | Do not add a second interactive login. Use Easy Auth later. |
| Low | Compose does not set an image name | docker-compose.yml service ace-api | Portainer uses a local build | Pin jobtrack:&lt;tag&gt; in the registry |

## 17. Build and deployment procedure

Local validation: from the repository root run the test script named in package.json (npm test). A failing typecheck is called out in the container section when the image build skips it.
Local container build: docker build -t jobtrack:&lt;IMAGE_TAG&gt; -f Dockerfile.api .
Local container test: docker run --rm -p 5000:5000 -e PORT=5000 -e NODE_ENV=production jobtrack:&lt;IMAGE_TAG&gt; then open http://127.0.0.1:5000/health/live.
Azure Government login (CLI): az cloud set --name AzureUSGovernment then az login. Portal: https://portal.azure.us.
ACR login: az acr login --name &lt;ACR_NAME&gt;. The login server is &lt;ACR_LOGIN_SERVER&gt;. Do not invent the registry name. The planning name crace02 is a decision from the deployment notes, not a value stored as a registry login server in this repository. NEEDS CONFIRMATION.
Tag: docker tag jobtrack:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/jobtrack:&lt;IMAGE_TAG&gt;
Push: docker push &lt;ACR_LOGIN_SERVER&gt;/jobtrack:&lt;IMAGE_TAG&gt;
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

Proposed app app-ace-jobtrack-dev. Image jobtrack:dev-&lt;sha&gt; built from Dockerfile.api. Database ace_jobtrack_db_staging. Group app-jobtrack-dev. WEBSITES_PORT=5000. Web sockets on. One instance. All ENABLE_CRON, ENABLE_EMAIL, ENABLE_SALESFORCE, ENABLE_GITHUB_PROMOTION false. Health /health/live.

## 19. Production settings

app-ace-jobtrack-prod. Numbered tag. Database ace_jobtrack_db. Group app-jobtrack-prod including Production NJ. Separate vault. Same flags off until each integration is approved. One instance. Rollback to the previous tag with RUN_STARTUP_DDL=false.

Do not copy Development secret values into Production. Use a separate vault and a separate database login.

## 20. Test plan

| Test | Steps | Expected result | Evidence to capture |
| --- | --- | --- | --- |
| Startup | Start the container with PORT=5000. | Process logs that it is listening. It does not exit. | Container log |
| Liveness | GET /health/live | HTTP 200 and JSON status ok | HTTP status and body |
| Readiness | GET /health/ready | HTTP 200 when the database and required jt_* objects are visible, otherwise 503 | HTTP status and body, no connection string |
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

Previous image tag. Leave new columns in place. Do not drop jt_* or registry rows. Confirm liveness and readiness. Re-check that scheduled email is still false so a rollback cannot send a backlog of mail.

## 22. Azure administrator action items

| Action | Azure page or resource | Required information | Blocking | Verification |
| --- | --- | --- | --- | --- |
| Build from Dockerfile.api | Registry | Context is the repo root | Blocking | Image starts and /health/live returns 200 |
| Web sockets on | Configuration, General settings | /ws | Blocking for live screens | Upgrade requests reach the container |
| One instance | Scale out | Count 1 | Blocking | Scale blade shows 1 |
| PostgreSQL SELECT on est_orders and est_order_line_items | Database roles | JobTrack identity | Blocking for work-order lists | Work-order screen loads |
| Do not mount container.env full of secrets | Path mappings | Secrets belong in Key Vault | Blocking | No github-promotion.json on the app |

## 23. Application owner action items

- Confirm the image is built from Dockerfile.api.
- Copy PIN_PEPPER and SESSION_SECRET from the password manager.
- Keep every cron and mail flag false for the first Dev test.
- Write the header reader. Leave the PIN as the shop-floor identity.
- Acceptance: ready is 200, a timer can be started in Dev, and no email leaves the app.

## 24. Open questions

1. Which cron flags must stay off through Production cutover? Why: compose lists many ENABLE_CRON names. Who: shop supervisor and Shivam. Blocks Dev boot: no, if all are false. Blocks Production: yes if any mail job is unknown.

2. Where do floor plans go before Blob code exists? Why: local disk will not survive. Who: Shivam. Blocks Dev boot: no. Blocks the floor-plan screen: yes.

## 25. Final readiness checklist

Complete:
- Dockerfile.api runs as node and exposes /health/live.
- Startup DDL is off in production.
- WebSocket path is /ws.

Required before Dev deployment:
- Push jobtrack:&lt;tag&gt;.
- db:deploy against the staging database.
- Set mail, Salesforce, GitHub, and cron flags false.

Required before Dev testing:
- A known PIN.
- est_orders readable.
- One office tester.

Required before Production:
- Header reader.
- Production database.
- Durable plan for floor plans.
- Production NJ in the group.

Recommended after deployment:
- Application Insights.
- Blob for floor plans.
- Graph for the scorecard.

## 26. Evidence appendix

| Finding | File | Line or range | What it proves |
| --- | --- | --- | --- |
| Production Dockerfile | Dockerfile.api | 1-44 | Alpine, node user, port 5000, health check |
| Compose target | docker-compose.yml | 56-67 | dockerfile Dockerfile.api, port 6080:5000 |
| Health | server/health.ts | 6-14 | Live and ready routes |
| DDL skipped | server/index.ts | 465 | Production log when DDL is false |
| WebSocket | server/websocket.ts | 18 | Path /ws |
| Trust proxy | server/index.ts | 33 | One proxy hop |
| Estimate tables | server/orders.ts | 467-627 | SELECT from est_orders and est_order_line_items |

Important files reviewed: Dockerfile.api, Dockerfile, docker-compose.yml, package.json, server/index.ts, server/health.ts, server/websocket.ts, server/pgConfig.ts, server/aceSso.ts, server/orders.ts, docs/azure-government-deployment.md, docs/jobtrack-app-workflow.md.

Obsolete or conflicting: The root Dockerfile. Compose comments that tell an operator to put a GitHub token in github-promotion.json.

Missing expected files: No pinned image: line in compose. No Bicep. Floor-plan Blob client does not exist.

