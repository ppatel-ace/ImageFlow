# Azure readiness after the local changes

15 December 2026, 2:23 PM ET. This reads the working trees, including changes that are not committed and not in any image. No container was built. No secret values are included. Inventory and Veloce were not re-opened: this environment still cannot see inventory-vault, and Veloce has no repository.

## Verdict

None of the six apps are ready for people to sign in on Azure. Fred can still create the web apps and leave them stopped. The first images, tagged 1.0.0 from the current GitHub trees, do not contain the header reader.

ImageFlow is the only app where a valid platform header becomes the user the rest of the code already reads. JobTrack, Estimate Pro, and GuestFlow can reject a missing header, and then the existing session, PIN, or route checks still decide access. Inventory has no header reader in this environment. Veloce has no code.

Do not set AUTH_MODE=azure-app-service until Easy Auth is on. That mode trusts X-MS-CLIENT-PRINCIPAL because App Service replaces a client-supplied copy. With Easy Auth off, a caller can send the header.

## What was checked

| Gate | Meaning |
| --- | --- |
| Boot closed | The process listens, /health/live does not need the database, /health/ready checks it, and an anonymous caller is refused when the Azure settings Fred named are set. |
| Header sign-in | AUTH_MODE=azure-app-service plus a configured group object id lets a signed-in person use the app. Empty group list fails closed. |
| Production | The fixes Fred named for Production are in the tree that would be tagged. |

## By app

| App | Boot closed | Header sign-in | Production | What the code does now |
| --- | --- | --- | --- | --- |
| ImageFlow | Yes, with ENABLE_SSO=true on Azure. Leave that flag as it is on Portainer. | Wired. Routes already read aceSsoUser, and Azure mode fills that from the header. | No | GET /health still returns SFTP password length and dollar count. Static files still send Access-Control-Allow-Origin: *. trust proxy turns on only for Azure mode or TRUST_PROXY=1. SharePoint still uses a client secret or certificate. Photos stay off. |
| JobTrack | Yes, from Dockerfile.api, with every ENABLE_CRON_* false and JOBTRACK_SCHEDULED_EMAILS=false. | The door checks the header. The routes still require the old session token, SSO cookie, or PIN. azurePrincipal is not read again. | No | POST /api/tablets/update-location is open today and sends Access-Control-Allow-Origin: *. Azure mode would require a header on that path too, which the Android caller does not send. Floor plans are still files. The image build skips tsc. |
| Estimate Pro | Yes, once SESSION_SECRET comes from Key Vault. The local tree refuses to start in production without it. | requireAuth accepts the header and sets the user role to the literal user. Registry role is not read. POST /api/auth/login does not use requireAuth, so password login stays reachable. | No | The image build runs npm run build and skips the typecheck. Buy-list routes stay on until ENABLE_BUY_LIST_CRON=false. |
| GuestFlow | The local Dockerfile runs as node and has /health/live and /health/ready. DB_AUTH_MODE=azure-identity throws at startup. Leave the app stopped. | Staff routes that call requireAuth check the header. GET /api/customers and POST /api/customers do not. Visitor pages stay public. | No | Session secret is required or the process exits. Managed-identity database login is not implemented. |
| Inventory | Not re-checked today. No header reader was written here. | No | No | Do not treat the running container as this code. It still needs a rebuild from main for the earlier startup fix. |
| Veloce | No source. The placeholder web apps stay stopped. | No | No | Nothing to build. |

## Tests run today

| App | Command result |
| --- | --- |
| ImageFlow | 9 passed, server/azureAppServiceAuth.test.ts |
| JobTrack | 9 passed, server/azureAppServiceAuth.test.ts |
| Estimate Pro | 14 passed, header tests plus session secret and buy-list flag |
| GuestFlow | 13 passed, header tests plus health and printer flag |
| Images | Not built. docker is not installed here. |
| Full suites and tsc | Not run. |

## Settings that keep a first boot closed

| App | Set these. Leave AUTH_MODE unset until Easy Auth ships. |
| --- | --- |
| ImageFlow | ENABLE_SSO=true. Leave SFTP, SharePoint photos, the Teams webhook, and Google Drive unset. Probes use /health/live and /health/ready. |
| JobTrack | JOBTRACK_SCHEDULED_EMAILS=false and every ENABLE_CRON_* false. One instance. Build Dockerfile.api. |
| Estimate Pro | SESSION_SECRET from Key Vault. ENABLE_BUY_LIST_CRON=false. |
| GuestFlow | Stay stopped. ENABLE_LABEL_PRINTER=false. |
| Inventory and Veloce | Stay stopped until their code is in the image that will run. |

## Still local only

The header reader, Estimate Pro session change, GuestFlow health routes, and GuestFlow non-root user are uncommitted on azure-dev/imageflow, azure-dev/jobtrack, azure-dev/estimate-pro, and azure-dev/guestflow. A pull of GitHub main will not include them. Portainer is unchanged.
