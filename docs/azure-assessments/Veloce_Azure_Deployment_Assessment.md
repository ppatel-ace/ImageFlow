# Veloce Azure Government deployment assessment

Repository: Not in the ppatel-ace repositories this agent can read. Inspected branch or ref: No code. Searches of the local checkouts and of GitHub for a veloce repository returned none.. Generated 15 December 2026, 1:36 PM America/New_York.

Status labels used below: Confirmed from code, Inferred from code, NEEDS CONFIRMATION.

## 1. Executive summary

**Readiness: Blocked pending information.**

Veloce is named in the deployment decisions as the replacement for Salesforce. No source tree, Dockerfile, package.json, or health route was found. This report does not invent a port, image, database, or secret list. The Azure administrator can reserve a placeholder web app. Nothing should be deployed into it.

Major blockers:
- The code location is unknown. NEEDS CONFIRMATION.
- Image, port, startup command, health path, database, and secrets cannot be determined.

Recommended next action: Leave the placeholder web apps empty until the repository is identified and a real assessment is written.

## 2. Application identity

- Confirmed name: Veloce, from the deployment decision note only. Not from code.
- Purpose: NEEDS CONFIRMATION. Described as the Salesforce replacement.
- Repository: NEEDS CONFIRMATION
- Version: NEEDS CONFIRMATION
- Owner: NEEDS CONFIRMATION
- Users: NEEDS CONFIRMATION
- URLs: None in code
- Existing host: NEEDS CONFIRMATION

## 3. Technology stack

| Technology | Detected version | Purpose | Evidence |
| --- | --- | --- | --- |
| Language | NEEDS CONFIRMATION | Unknown | No repository |
| Framework | NEEDS CONFIRMATION | Unknown | No repository |
| Database | NEEDS CONFIRMATION | Unknown | No repository |

## 4. Application architecture

No entry point was found. No request flow is confirmed.

Request flow, confirmed pieces only:

NEEDS CONFIRMATION. Do not draw Entra or PostgreSQL as required until the code is found.

## 5. Container assessment

No Dockerfile was found. Linux App Service suitability is NEEDS CONFIRMATION. Do not build an image.

Image name to push: `veloce`. Dev tag convention: `veloce:dev-&lt;git-sha&gt;`. Production tag convention: `veloce:1.0.&lt;n&gt;` and never `latest`. Confirmed compose default, where one exists, is stated in the container notes. The registry login server is NEEDS CONFIRMATION.

Build: `docker build -t veloce:&lt;IMAGE_TAG&gt; -f NEEDS CONFIRMATION .`

Tag: `docker tag veloce:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/veloce:&lt;IMAGE_TAG&gt;`

Push: `docker push &lt;ACR_LOGIN_SERVER&gt;/veloce:&lt;IMAGE_TAG&gt;`

## 6. Port and startup settings

The container command is the startup command in the table. The process serves HTTP. App Service terminates HTTPS.

| Setting | Value | Evidence |
| --- | --- | --- |
| Container port | NEEDS CONFIRMATION | No listen call |
| WEBSITES_PORT | NEEDS CONFIRMATION | App Service must be told the container port. Inferred from the listen port. |
| Startup command | NEEDS CONFIRMATION | No Dockerfile |
| Health path | NEEDS CONFIRMATION | No route |
| Expected liveness | NEEDS CONFIRMATION | No route |
| Readiness | NEEDS CONFIRMATION: NEEDS CONFIRMATION | No route |
| HTTPS | Terminated by App Service or the reverse proxy. The process listens on HTTP. | Container EXPOSE and listen host 0.0.0.0. |
| WebSockets | NEEDS CONFIRMATION | No code |
| Always On | Recommended. The process runs in-process jobs. | Section 4. |
| Worker count | One container process. Do not set a Node cluster. NEEDS CONFIRMATION only if a second replica is required. | No cluster module was found in the entry files reviewed. |

## 7. Authentication and authorization

NEEDS CONFIRMATION. No authentication module was found because the repository was not found.

Recommendation: **NEEDS CONFIRMATION.** Do not enable Easy Auth on an empty placeholder and call it done.

Planned groups for this app: NEEDS CONFIRMATION. No app-veloce group was found in code.. The code does not read those group names today. Code changes are required before Easy Auth can enforce them. Confirmed by the absence of X-MS-CLIENT-PRINCIPAL in the server tree reviewed, and by the cookie checks cited above.

Dev redirect, proposed: `https://&lt;APP&gt;.dev.azureapps.aceelectronics.com/.auth/login/aad/callback`. Production redirect, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/login/aad/callback`. Logout, proposed: `https://&lt;APP&gt;.azureapps.aceelectronics.com/.auth/logout`. Hostnames are NEEDS CONFIRMATION. The code today builds the SSO callback as APP_URL plus the path cited in the auth section, not an Easy Auth callback.

Graph permissions: only where section 12 shows a Graph call. Easy Auth itself needs the openid, profile, and email scopes plus the group claim. NEEDS CONFIRMATION for the exact group claim configuration in Entra.

## 8. Database assessment

NEEDS CONFIRMATION. Do not create a Veloce database until the schema is known. Salesforce replacement does not by itself prove PostgreSQL.

Deployment rights: the migration command in this section may CREATE and ALTER. Run it as a deployer role, not as the runtime login, except where the section says the process itself migrates on startup.

Runtime rights: SELECT, INSERT, UPDATE, DELETE on the tables the app owns, plus the extra grants named in this section. No CREATE or DROP for the runtime login when startup DDL is off.

## 9. Environment variables

| Variable | Purpose | Required | Example format | Dev/Prod difference | Sensitive | Location | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| None confirmed | No code | NEEDS CONFIRMATION | n/a | n/a | n/a | Not recommended | No repository |

Values are formats, not live secrets. A complete extra list may exist in docker-compose environment keys cited in the evidence column.

## 10. Azure Key Vault secrets

| Secret name | Purpose | Code reference | Scope | Required before deploy | Rotation |
| --- | --- | --- | --- | --- | --- |
| None confirmed | No secret names in code | n/a | n/a | No | n/a |

No secret values are copied into this report.

## 11. Storage and file persistence

NEEDS CONFIRMATION. No file paths were found.

Recommendation: **Needs confirmation.**

## 12. External dependencies

| Integration | Purpose | Host or endpoint | Port | Authentication | Secret | Network | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Salesforce replacement | Named only in the decision note | NEEDS CONFIRMATION | NEEDS CONFIRMATION | NEEDS CONFIRMATION | NEEDS CONFIRMATION | Do not open outbound paths yet | No code |

## 13. Network requirements

No outbound destinations are confirmed. Do not allow-list Salesforce or any other host for this app until the code is reviewed.

| Destination | Port | Why | Required |
| --- | --- | --- | --- |
| None confirmed | n/a | No code | Not needed yet |

## 14. Certificates and HTTPS

NEEDS CONFIRMATION. Do not install a certificate on a placeholder that serves no app.

The default Azure hostname can be used for the first test. Confirmed: the listen call does not require a specific certificate file to open the port. A custom DigiCert name is an App Service setting. NEEDS CONFIRMATION for the certificate resource.

## 15. Logging, monitoring, and diagnostics

NEEDS CONFIRMATION. No logging framework was found.

Application Insights is Recommended, not present in the entry files reviewed. App Service log stream is Required for the first deploy. Retention is an Azure setting. NEEDS CONFIRMATION for the retention period.

## 16. Security review

| Severity | Finding | Evidence | Deployment impact | Remediation |
| --- | --- | --- | --- | --- |
| Informational | No source was available to review | Repository search | A placeholder must not receive production traffic | Identify the repository before any security claim |

## 17. Build and deployment procedure

Local validation: from the repository root run the test script named in package.json (NEEDS CONFIRMATION). A failing typecheck is called out in the container section when the image build skips it.
Local container build: docker build -t veloce:&lt;IMAGE_TAG&gt; -f NEEDS CONFIRMATION .
Local container test: docker run --rm -p NEEDS CONFIRMATION:NEEDS CONFIRMATION -e PORT=NEEDS CONFIRMATION -e NODE_ENV=production veloce:&lt;IMAGE_TAG&gt; then open http://127.0.0.1:NEEDS CONFIRMATIONNEEDS CONFIRMATION.
Azure Government login (CLI): az cloud set --name AzureUSGovernment then az login. Portal: https://portal.azure.us.
ACR login: az acr login --name &lt;ACR_NAME&gt;. The login server is &lt;ACR_LOGIN_SERVER&gt;. Do not invent the registry name. The planning name crace02 is a decision from the deployment notes, not a value stored as a registry login server in this repository. NEEDS CONFIRMATION.
Tag: docker tag veloce:&lt;IMAGE_TAG&gt; &lt;ACR_LOGIN_SERVER&gt;/veloce:&lt;IMAGE_TAG&gt;
Push: docker push &lt;ACR_LOGIN_SERVER&gt;/veloce:&lt;IMAGE_TAG&gt;
App Service (Portal): App Services, the Linux container app, Deployment Center, set the image and tag. Configuration, General settings, Startup Command: NEEDS CONFIRMATION. Configuration, Application settings, add WEBSITES_PORT=NEEDS CONFIRMATION.
Key Vault references: for each secret, the application setting value is @Microsoft.KeyVault(VaultName=&lt;VAULT&gt;;SecretName=&lt;secret&gt;). The app's managed identity needs Key Vault Secrets User on that vault.
Managed identity: Identity, System assigned, On. For PostgreSQL, DB_AUTH_MODE=azure-identity only where the code supports it (NEEDS CONFIRMATION).
Database: set the URL variable named in section 8. Do not put the password in the image.
Authentication: leave App Service Authentication off until the header reader described in section 7 is in the image. Portal: Authentication, Identity provider, Microsoft.
Health check: Monitoring, Health check, path NEEDS CONFIRMATION.
Restart: Overview, Restart.
Smoke test: GET NEEDS CONFIRMATION returns the response in section 6. Then exercise one signed-in read and one write from section 20.
Rollback: Deployment Center, pick the previous tag &lt;PREVIOUS_IMAGE_TAG&gt;, restart, and repeat the health check. Do not drop database objects as part of an image rollback.

## 18. Development settings

Proposed empty app app-ace-veloce-dev. No image. No database. No secrets. Authentication off.

## 19. Production settings

Proposed empty app app-ace-veloce-prod. Same. Do not point a custom hostname at it until an assessment from code exists.

Do not copy Development secret values into Production. Use a separate vault and a separate database login.

## 20. Test plan

| Test | Steps | Expected result | Evidence to capture |
| --- | --- | --- | --- |
| Startup | Start the container with PORT=NEEDS CONFIRMATION. | Process logs that it is listening. It does not exit. | Container log |
| Liveness | GET NEEDS CONFIRMATION | NEEDS CONFIRMATION | HTTP status and body |
| Readiness | GET NEEDS CONFIRMATION | NEEDS CONFIRMATION | HTTP status and body, no connection string |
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

There is no image to roll back. Deleting the placeholder is an Azure change. NEEDS CONFIRMATION.

## 22. Azure administrator action items

| Action | Azure page or resource | Required information | Blocking | Verification |
| --- | --- | --- | --- | --- |
| Reserve the placeholder and leave it stopped | App Service | No image | Non-blocking | The site does not answer a business URL |

## 23. Application owner action items

- Find the Veloce repository and send the same facts the other apps have: image, port, startup, health, database, secrets, and integrations.

## 24. Open questions

1. Where is the Veloce source? Why: nothing else can be configured. Who: the person who owns the Salesforce replacement. Blocks Dev of Veloce: yes. Blocks the other five apps: no.

## 25. Final readiness checklist

Complete:
- The absence of a repository is recorded so nobody invents a port or a secret.

Required before Dev deployment:
- The source repository.

Required before Dev testing:
- A real assessment from that source.

Required before Production:
- Everything in that future assessment.

Recommended after deployment:
- Nothing until the code exists.

## 26. Evidence appendix

| Finding | File | Line or range | What it proves |
| --- | --- | --- | --- |
| No local match | ImageFlow, JobTrack, EstimateFlow, guest-flow trees | search | No Veloce application |
| No GitHub repository match | ppatel-ace search | 15 December 2026 | No veloce repo visible to this agent |

Important files reviewed: None.

Obsolete or conflicting: None.

Missing expected files: The entire application.

