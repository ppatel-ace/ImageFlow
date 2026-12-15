# GuestFlow Azure Government deployment assessment

Repository: ppatel-ace/guest-flow. Inspected branch or ref: local checkout /agent/repos/guest-flow. Generated 15 December 2026, 1:36 PM America/New_York.

Status labels used below: Confirmed from code, Inferred from code, NEEDS CONFIRMATION.

## 1. Executive summary

**Readiness: Code changes required.**

GuestFlow is the front-desk and visitor check-in application, including RSVP QR pages that open on a visitor's phone. It is Node.js 22 and Express. The container listens on PORT, default 5000 in the image and 6055 in compose, because compose uses host networking. There is no /health/live or /health/ready. The image does not set USER, so it runs as root. It has no DB_AUTH_MODE or PGSSLMODE implementation. Migrations run after listen. Visitor pages must stay outside Entra sign-in.

Major blockers:
- No health routes. A platform probe of / only proves that some HTTP response came back.
- Dockerfile runner stage never sets USER. The process is root.
- No managed-identity database code. A passwordless Azure database will not connect.
- Visitor routes /scan, /kiosk, /guest-check-in, and /rsvp-arrival are public (server/publicPageRouting.ts). The whole site cannot sit behind Easy Auth.
- The label printer is a LAN device. App Service cannot reach it until a site path exists.

Recommended next action: Do not put GuestFlow in the first wave. Fred can reserve the web app, identity, and database. Move the app after health routes, a non-root user, and azure-identity database support exist.

## 2. Application identity

- Confirmed name: GuestFlow. Image guestflow-guestflow. Container guestflow-app.
- Purpose: Visitor check-in, kiosk, and RSVP. Confirmed by server/publicPageRouting.ts and server/rsvpGuestRoutes.ts.
- Repository: ppatel-ace/guest-flow
- Version: package.json 1.1.1
- Owner: NEEDS CONFIRMATION
- Users: Front-desk staff and visitors. Visitors are not Entra users.
- URLs: SSO default https://sso.aceelectronics.com. APP_DOMAIN aceelectronics.com. Historical host guestflow.aceelectronics.com is in publicPageRouting.ts.
- Existing host: Docker with network_mode host and PORT 6055 (docker-compose.yml lines 8-16).

## 3. Technology stack

| Technology | Detected version | Purpose | Evidence |
| --- | --- | --- | --- |
| Node.js | 22, alpine runtime | Runtime | Dockerfile lines 1 and 22 |
| Express | package.json | HTTP | server/index.ts |
| React and Vite | build script | Browser | package.json |
| postgres / drizzle | dependencies | PostgreSQL | package.json and server/migrate.ts |
| @azure/msal-node | 5.2.2 | Dependency present | package.json. Not a database token path. |
| Playwright | RSVP test | UI test | package.json test:rsvp-fullscreen |

## 4. Application architecture

server/index.ts sets trust proxy (line 27), registers routes, listens on 0.0.0.0 (lines 211-217), and only then runs checkConnection and runMigrations (lines 219-226). A migration failure is logged and the process stays up. Public pages are listed in server/publicPageRouting.ts. RSVP QR links point at /rsvp-arrival. Badge printing uses a printer host and port 9100 by default. There is no separate queue.

Request flow, confirmed pieces only:

Visitor phone or front-desk tablet -> Express -> PostgreSQL guestflow database. Staff SSO is a cookie. Entra is not on the visitor path. The printer is a LAN socket.

## 5. Container assessment

Multi-stage. Builder node:22 runs npm ci and npm run build. Runner node:22-alpine copies node_modules, dist, migrations, and server/data. ENV PORT=5000. EXPOSE 5000. CMD node dist/index.cjs. No USER instruction, so the user is root. No HEALTHCHECK. Compose sets network_mode host and PORT 6055, image name guestflow-guestflow:latest. Host networking is not how App Service works. The listen port inside App Service should be the container port, proposed 5000, with WEBSITES_PORT=5000. NEEDS CONFIRMATION if operations insist on 6055.

Image name to push: `guestflow`. Dev tag convention: `guestflow:dev-&lt;git-sha&gt;`. Production tag convention: `guestflow:1.0.&lt;n&gt;` and never `latest`. Confirmed compose default, where one exists, is stated in the container notes. The registry login server is NEEDS CONFIRMATION.

Build: `docker build -t guestflow:&lt;IMAGE_TAG&gt; -f Dockerfile .`

Tag: `docker tag guestflow:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/guestflow:&lt;IMAGE_TAG&gt;`

Push: `docker push &lt;ACR_LOGIN_SERVER&gt;/guestflow:&lt;IMAGE_TAG&gt;`

## 6. Port and startup settings

The container command is the startup command in the table. The process serves HTTP. App Service terminates HTTPS.

| Setting | Value | Evidence |
| --- | --- | --- |
| Container port | 5000 | Dockerfile ENV PORT=5000. Compose overrides PORT to 6055 because of host networking. |
| WEBSITES_PORT | 5000 | App Service must be told the container port. Inferred from the listen port. |
| Startup command | node dist/index.cjs | Dockerfile CMD and package.json start |
| Health path | / | No /health/live route in server/. sso/src/index.ts has GET /health for a different process. |
| Expected liveness | Some HTTP response. This is not a real health check. | No /health/live route in server/. sso/src/index.ts has GET /health for a different process. |
| Readiness | none: Not implemented. Add /health/ready later in server/index.ts. | Search of server/*.ts found no /health/ready |
| HTTPS | Terminated by App Service or the reverse proxy. The process listens on HTTP. | Container EXPOSE and listen host 0.0.0.0. |
| WebSockets | Not found in server/index.ts | No WebSocketServer in the entry file |
| Always On | Recommended. The process runs in-process jobs. | Section 4. |
| Worker count | One container process. Do not set a Node cluster. NEEDS CONFIRMATION only if a second replica is required. | No cluster module was found in the entry files reviewed. |

## 7. Authentication and authorization

ace_sso cookie for staff (compose SSO_JWT_SECRET and SSO_LOGIN_URL). Visitor pages are unauthenticated on purpose. Session secret defaults to a placeholder string in docker-compose.yml line 18. GUESTFLOW_GROUP_ID is set in compose line 37 and is not read by any server TypeScript file. Email uses MSAL against login.microsoftonline.us and graph.microsoft.us (server/email.ts lines 20-39) and stays off when the secret is missing. Turnstile and a fingerprint HMAC are optional (server/index.ts warnings around lines 180-184). trust proxy is 1. No Easy Auth header. Putting the whole app behind app-guestflow-prod would block visitor phones.

Recommendation: **D. A hybrid, after the code change.** Staff pages can use Easy Auth. Visitor check-in and RSVP must stay public. Easy Auth supports excluding paths, and the application must allow those paths. That exclusion list is not configured in code today.

Planned groups for this app: app-guestflow-dev and app-guestflow-prod for staff only. The code does not read those group names today. Code changes are required before Easy Auth can enforce them. Confirmed by the absence of X-MS-CLIENT-PRINCIPAL in the server tree reviewed, and by the cookie checks cited above.

Dev redirect, proposed: `https://&lt;APP&gt;.dev.azureapps.aceelectronics.com/.auth/login/aad/callback`. Production redirect, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/login/aad/callback`. Logout, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/logout`. Hostnames are NEEDS CONFIRMATION. The code today builds the SSO callback as APP_URL plus the path cited in the auth section, not an Easy Auth callback.

Graph permissions: only where section 12 shows a Graph call. Easy Auth itself needs the openid, profile, and email scopes plus the group claim. NEEDS CONFIRMATION for the exact group claim configuration in Entra.

## 8. Database assessment

PostgreSQL through DATABASE_URL only. No SSL mode helper and no Entra token. The planning database name guestflow is not hard-coded. Migrations run on startup after listen (server/index.ts lines 221-223), so this identity needs to own its database or have DDL rights. That is different from the other apps. Tables use the gf_* prefix (shared/schema.ts). Optional writes to ace_crm.companies, contacts, and visits use the same DATABASE_URL (server/aceCrmSync.ts). If that schema is absent the sync logs and skips. Do not put GuestFlow in the shared job database to reach ace_crm.

Deployment rights: the migration command in this section may CREATE and ALTER. Run it as a deployer role, not as the runtime login, except where the section says the process itself migrates on startup.

Runtime rights: SELECT, INSERT, UPDATE, DELETE on the tables the app owns, plus the extra grants named in this section. No CREATE or DROP for the runtime login when startup DDL is off.

## 9. Environment variables

| Variable | Purpose | Required | Example format | Dev/Prod difference | Sensitive | Location | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PORT | Listen port | No | 5000 on App Service | Compose uses 6055 only for host networking | No | App Service setting | Dockerfile and compose |
| DATABASE_URL | PostgreSQL | Yes | postgresql://user@host:5432/guestflow | Dev and Prod differ | Yes | Key Vault | compose line 17 |
| SESSION_SECRET | Sessions | Yes | long random | Different | Yes | Key Vault | compose line 18 |
| SSO_JWT_SECRET | Staff cookie | Until header change | existing | Remove later for staff | Yes | Key Vault | compose lines 23-24 |
| TURNSTILE_SECRET_KEY | Bot check | No | secret | NEEDS CONFIRMATION | Yes | Key Vault | docker-compose.yml line 20 |
| FINGERPRINT_HMAC_SECRET | Timing token | No | secret | NEEDS CONFIRMATION | Yes | Key Vault | docker-compose.yml line 19 |
| LABEL_PRINTER_IP | Badge printer address | No | site IP | Same site | No | App Service setting | docker-compose.yml line 39 |
| LABEL_PRINTER_PORT | Badge printer | No | 9100 | Same | No | App Service setting | docker-compose.yml line 40 |
| EMAIL_TENANT_ID | Graph mail tenant | No | guid | NEEDS CONFIRMATION | No | App Service setting | server/email.ts lines 11 and 29 |
| EMAIL_CLIENT_ID | Graph mail app | No | guid | Separate per environment | No | App Service setting | server/email.ts line 30 |
| EMAIL_CLIENT_SECRET | Graph mail secret | No | secret | Off for first deploy | Yes | Key Vault | server/email.ts lines 13 and 31 |
| EMAIL_FROM | Sender mailbox | No | mailbox | NEEDS CONFIRMATION | No | App Service setting | docker-compose.yml line 31 |
| PLATFORM_INGEST_URL | ACE Hub audit | No | https host | Off. Hub is not moving. | No | Not recommended | docker-compose.yml line 28 |
| GUESTFLOW_GROUP_ID | Compose-only group id | No | guid | Not read by server code | No | Not recommended until code reads it | docker-compose.yml line 37. No server match. |

Values are formats, not live secrets. A complete extra list may exist in docker-compose environment keys cited in the evidence column.

## 10. Azure Key Vault secrets

| Secret name | Purpose | Code reference | Scope | Required before deploy | Rotation |
| --- | --- | --- | --- | --- | --- |
| guestflow-database-url | PostgreSQL password URL until identity code exists | DATABASE_URL | Separate | Yes | Replace with identity auth later |
| guestflow-session-secret | Sessions | SESSION_SECRET | Separate | Yes | Do not use the compose placeholder |
| guestflow-sso-jwt | Staff cookie | SSO_JWT_SECRET | Until the staff header change | Conditional | Remove later |
| guestflow-turnstile | Cloudflare Turnstile | TURNSTILE_SECRET_KEY | NEEDS CONFIRMATION | No | Vendor rotation |
| guestflow-fingerprint | Request timing token | FINGERPRINT_HMAC_SECRET | Separate | No | Rotate with a deploy |
| guestflow-email-secret | Graph sendMail | EMAIL_CLIENT_SECRET | Off until check-in mail is approved | No | App registration rotation |
| guestflow-platform-audit | Hub ingest | PLATFORM_AUDIT_INGEST_SECRET | Off | No | Not used while Hub stays off |

No secret values are copied into this report.

## 11. Storage and file persistence

No floor-plan directory. RSVP and visitor rows are in PostgreSQL. Badge printing is a network device, not a file. Migrations and server/data are in the image. Restart keeps database rows. It does not keep an in-memory printer queue if one exists. NEEDS CONFIRMATION for any upload directory beyond the database. No /mnt/sage and no /app/config.

Recommendation: **No persistent disk required for visitor records. The printer is a network dependency, not storage..**

## 12. External dependencies

| Integration | Purpose | Host or endpoint | Port | Authentication | Secret | Network | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | Visitors and RSVP | DATABASE_URL | 5432 | Password today | Yes | Private | server/index.ts |
| Label printer | Badges | site LAN | 9100 default | None in compose | No | Site network Azure cannot reach yet | compose LABEL_PRINTER_PORT |
| ACE SSO | Staff | sso.aceelectronics.com | 443 | JWT | Yes | Until staff header change | compose |
| Cloudflare Turnstile | Bot challenge | Cloudflare | 443 | Secret key | Yes | Public Internet | server/index.ts warning |
| ace_crm | Optional company sync | same DATABASE_URL | 5432 | Database | No extra | Skip if schema missing | server/aceCrmSync.ts |
| Microsoft Graph mail | Check-in notifications | graph.microsoft.us sendMail and login.microsoftonline.us | 443 | Client secret | Yes | Off until EMAIL_CLIENT_SECRET is set | server/email.ts lines 17-23 and 31 |

## 13. Network requirements

Inbound HTTPS. Visitor phones must reach the public pages. Outbound PostgreSQL. Printer port 9100 on the site LAN is not reachable from App Service until hybrid networking exists. Turnstile needs public Internet if enabled. Host networking in compose does not translate to App Service.

| Destination | Port | Why | Required |
| --- | --- | --- | --- |
| PostgreSQL | 5432 | Application data | Required when the app moves |
| Visitor Internet | 443 | RSVP and check-in | Required for those pages |
| Printer | 9100 | Badges | Not available until the site path exists |
| Cloudflare | 443 | Turnstile | Only if the secret is set |

## 14. Certificates and HTTPS

The process does not load a TLS certificate in the Dockerfile. App Service would terminate HTTPS. No PGSSLROOTCERT handling exists, so a private CA cannot be configured without a code change. The default hostname is fine for a later smoke test. Do not deploy this image expecting verify-full.

The default Azure hostname can be used for the first test. Confirmed: the listen call does not require a specific certificate file to open the port. A custom DigiCert name is an App Service setting. NEEDS CONFIRMATION for the certificate resource.

## 15. Logging, monitoring, and diagnostics

console.log and console.warn. Startup prints warnings when Turnstile or the fingerprint secret is missing (server/index.ts around 180-184). Database setup failures are logged and do not exit (lines 221-226). No Application Insights. No health JSON.

Application Insights is Recommended, not present in the entry files reviewed. App Service log stream is Required for the first deploy. Retention is an Azure setting. NEEDS CONFIRMATION for the retention period.

## 16. Security review

| Severity | Finding | Evidence | Deployment impact | Remediation |
| --- | --- | --- | --- | --- |
| High | Container runs as root | Dockerfile runner stage has no USER | A compromise is root in the container | Add a non-root user before Azure |
| High | No database TLS or Entra token support | No DB_AUTH_MODE or PGSSLMODE in server/ | Cannot use the passwordless Azure database | Port the pgConfig pattern before cutover |
| High | No health routes | server/ has no /health/live | Probes cannot tell a live process from a broken one | Add the two routes |
| Medium | Session secret placeholder in compose | docker-compose.yml line 18 | A forgotten override uses a known string | Require a vault value and delete the default |
| Medium | Public visitor routes | server/publicPageRouting.ts | Easy Auth on the whole app blocks guests | Exclude those paths |
| Low | Compose tag latest | docker-compose.yml line 5 | An unpinned tag | Use a numbered tag |
| Informational | Nested jobtrack, inventory, and estimatepro folders | repository tree | They are not the GuestFlow server | Do not deploy those compose files from this repo |

## 17. Build and deployment procedure

Local validation: from the repository root run the test script named in package.json (npm run test:rsvp-fullscreen). A failing typecheck is called out in the container section when the image build skips it.
Local container build: docker build -t guestflow:&lt;IMAGE_TAG&gt; -f Dockerfile .
Local container test: docker run --rm -p 5000:5000 -e PORT=5000 -e NODE_ENV=production guestflow:&lt;IMAGE_TAG&gt; then open http://127.0.0.1:5000/.
Azure Government login (CLI): az cloud set --name AzureUSGovernment then az login. Portal: https://portal.azure.us.
ACR login: az acr login --name &lt;ACR_NAME&gt;. The login server is &lt;ACR_LOGIN_SERVER&gt;. Do not invent the registry name. The planning name crace02 is a decision from the deployment notes, not a value stored as a registry login server in this repository. NEEDS CONFIRMATION.
Tag: docker tag guestflow:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/guestflow:&lt;IMAGE_TAG&gt;
Push: docker push &lt;ACR_LOGIN_SERVER&gt;/guestflow:&lt;IMAGE_TAG&gt;
App Service (Portal): App Services, the Linux container app, Deployment Center, set the image and tag. Configuration, General settings, Startup Command: node dist/index.cjs. Configuration, Application settings, add WEBSITES_PORT=5000.
Key Vault references: for each secret, the application setting value is @Microsoft.KeyVault(VaultName=&lt;VAULT&gt;;SecretName=&lt;secret&gt;). The app's managed identity needs Key Vault Secrets User on that vault.
Managed identity: Identity, System assigned, On. For PostgreSQL, DB_AUTH_MODE=azure-identity only where the code supports it (not supported. No DB_AUTH_MODE in server/).
Database: set the URL variable named in section 8. Do not put the password in the image.
Authentication: leave App Service Authentication off until the header reader described in section 7 is in the image. Portal: Authentication, Identity provider, Microsoft.
Health check: Monitoring, Health check, path /.
Restart: Overview, Restart.
Smoke test: GET / returns the response in section 6. Then exercise one signed-in read and one write from section 20.
Rollback: Deployment Center, pick the previous tag &lt;PREVIOUS_IMAGE_TAG&gt;, restart, and repeat the health check. Do not drop database objects as part of an image rollback.

## 18. Development settings

Do not deploy the application in the first Dev wave. Reserve app-ace-guestflow-dev, group app-guestflow-dev, and an empty guestflow database. Image tag guestflow:&lt;tag&gt; only after the code changes. PORT 5000. Health will be /health/live once it exists.

## 19. Production settings

app-ace-guestflow-prod later. Own database. Staff group app-guestflow-prod. Visitor paths excluded from Easy Auth. Printer remains unavailable until the site network is connected. Separate vault. No Dev secrets.

Do not copy Development secret values into Production. Use a separate vault and a separate database login.

## 20. Test plan

| Test | Steps | Expected result | Evidence to capture |
| --- | --- | --- | --- |
| Startup | Start the container with PORT=5000. | Process logs that it is listening. It does not exit. | Container log |
| Liveness | GET / | Some HTTP response. This is not a real health check. | HTTP status and body |
| Readiness | GET none | Not implemented. Add /health/ready later in server/index.ts. | HTTP status and body, no connection string |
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

Previous tag once an image exists. Migrations run forward on startup and may not roll back. Take a database backup before the first migration. Confirm the process stays up even when migration fails, which the current code does, and then fix the schema forward.

## 22. Azure administrator action items

| Action | Azure page or resource | Required information | Blocking | Verification |
| --- | --- | --- | --- | --- |
| Reserve the web app, identity, and database only | App Service and PostgreSQL | Do not route visitors yet | Non-blocking for the other apps | Resources exist and the app is stopped |
| Do not enable Easy Auth on every path | Authentication | Exclusion list | Blocking at cutover | A phone can open /rsvp-arrival |
| Plan printer connectivity | Network | TCP 9100 to the site | Non-blocking for a no-badge test | A badge prints only after the path exists |

## 23. Application owner action items

- Add /health/live and /health/ready.
- Run the container as a non-root user.
- Add DB_AUTH_MODE=azure-identity and PGSSLMODE=verify-full.
- Keep visitor pages public.
- Acceptance, later: a visitor completes RSVP on a phone, a staff user in the group opens the roster, and readiness is 200.

## 24. Open questions

1. Is Cloudflare Turnstile required in Azure Government? Why: it is a public commercial service. Who: security. Blocks the reserved resources: no. Blocks Production check-in if the business requires it: yes.

2. Which printer IP will Azure use? Why: badges. Who: front desk and network. Blocks Dev reservation: no. Blocks badges: yes.

## 25. Final readiness checklist

Complete:
- Listen is before migrations, so a slow database does not block the port.
- Visitor and staff paths are distinguishable in code.
- Tables are prefixed gf_*.

Required before Dev deployment:
- Nothing for the application container.
- Reserved names only.

Required before Dev testing:
- The three code changes above.
- A test database guestflow.
- A visitor phone and a staff account.

Required before Production:
- Non-root image.
- Health routes.
- Identity database login.
- Path exclusions.
- Printer decision.

Recommended after deployment:
- Application Insights.
- Decide whether ace_crm sync stays off.

## 26. Evidence appendix

| Finding | File | Line or range | What it proves |
| --- | --- | --- | --- |
| Listen then migrate | server/index.ts | 211-226 | Port opens before migrations |
| No health route | server/ | search | No /health/live |
| Root container | Dockerfile | 22-38 | No USER |
| No Azure database mode | server/ | search for DB_AUTH_MODE | Password URL only |
| Public pages | server/publicPageRouting.ts | 13-22 | scan, kiosk, guest-check-in, rsvp-arrival |
| Host networking | docker-compose.yml | 8-16 | PORT 6055 on the host |
| Session placeholder | docker-compose.yml | 18 | Default secret string |

Important files reviewed: Dockerfile, docker-compose.yml, package.json, server/index.ts, server/publicPageRouting.ts, server/aceCrmSync.ts, server/migrate.ts, shared/schema.ts.

Obsolete or conflicting: Nested compose files under jobtrack/, inventory/, and estimatepro/ inside this repo. Host networking for App Service.

Missing expected files: Health routes. Non-root user. pg SSL and Entra token support. Azure deployment doc was not in the root listing.

