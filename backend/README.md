# Rusty.Lub trusted backend

Node.js 22+ / Express service. The production frontend defaults to the Render service `rustylub-auth` at `https://rustylub-auth.onrender.com`; the current Render blueprint specifies Frankfurt, Germany and automatic deploys from the repository. The repository also retains an alternative Google Cloud Run deployment script and older setup instructions; do not assume that Cloud Run is active in production without checking the live DNS and service configuration.

## Runtime routes

- GET /health — service health.
- GET /auth/steam — starts Steam OpenID.
- GET /auth/steam/callback — verifies the OpenID assertion, creates the Firebase profile and issues a short-lived exchange code.
- POST /auth/steam/exchange — consumes the one-time exchange code and returns a Firebase Custom Token.
- POST /auth/discord/start — requires a Firebase bearer token and returns a Discord OAuth authorization URL.
- GET /auth/discord/callback — validates the state cookie and Firestore state record, exchanges the code, and binds a unique Discord ID to the Steam profile.
- POST /auth/discord/unlink — removes the current user's Discord mapping.
- GET /public/server-status — optional read-only WebRCON serverinfo query; returns unavailable if RCON is not configured or unreachable.
- GET /public/player-stats — public player ranking, filtered to players with active separate publication consent.
- GET /public/player-stats/wipes — public wipe archive metadata.
- GET /me/player-stats — current user's own statistics, requires Firebase bearer token.
- GET /me/player-stats/public-consent and POST /me/player-stats/public-consent — read, grant or withdraw separate public leaderboard consent, requires Firebase bearer token and allowed frontend Origin.
- GET /vip/config — public availability and price configuration (no secrets).
- GET /vip/me — current user entitlement, requires Firebase bearer token.
- POST /payments/orders — create an idempotent Platega checkout order, requires Firebase bearer token.
- POST /payments/platega/callback — verifies Platega headers and authoritative transaction state, then updates the paid product order.
- GET /discord-boosts/config — public Discord Boosts availability and fixed retail price.
- POST /discord-boosts/orders — creates a Platega checkout for an even quantity of 2–40 one-month Discord boosts; requires Firebase bearer token.
- GET /discord-boosts/orders/:orderId — reads the authenticated user’s order and refreshes HoldBoost delivery status.
- GET /internal/carbon/jobs and POST /internal/carbon/ack — authenticated Carbon plugin synchronization and job acknowledgement.
- POST /internal/vip/demo-grant — optional private admin-only test grant, disabled unless `VIP_DEMO_SECRET` is configured.

Paid checkout uses Platega's verified callback and server-side transaction lookup. Discord Boosts use a fixed retail price of 36 RUB per boost, one-month duration and even quantities from 2 to 40. The backend creates the HoldBoost order only after Platega confirms payment, stores the supplier order ID and polls supplier status when the user opens the store or account. HOLDBOOST_API_KEY is server-only and must never be exposed through VITE_ variables. A confirmed VIP payment creates or renews a 10-day entitlement in Firestore; renewals add ten days to the later of the current expiry or the payment confirmation time. The Carbon plugin polls every 15 seconds, reads active SteamID64 entitlements from Firestore through the backend, applies native Rust queue-skip commands, persists its local managed-ID list, and removes expired, refunded, disputed or charged-back access. No public Beta checkout or free purchase button exists.

## Security

- Steam OpenID response is verified against Steam's check_authentication endpoint.
- Steam state uses a random HttpOnly Secure SameSite=Lax cookie and exact callback URL.
- Claimed SteamID64 must be canonical, in range and match signed OpenID identity fields.
- Nonces and exchange codes are one-time Firestore records with enforced expiration.
- Firebase UID is steam_<SteamID64>; Admin SDK creates the user and profile.
- Discord OAuth requests only identify. State is bound to the authenticated Steam UID; one Discord ID cannot be linked to multiple profiles. Access tokens are discarded after profile lookup.
- CORS allows only the exact frontend origin and credentials for the same-site auth subdomain.
- Public leaderboard rows require a separate account-level opt-in. The backend stores the current consent state and an append-only grant/withdrawal event with document version, text hash, categories and timestamp; revocation removes the row from public output.
- The RCON password is server-only. Production refuses plaintext ws:// and requires wss://. The public status route exposes only parsed online/player counts and never arbitrary command execution.
- No privileged secret is exposed via VITE_ variables.

## Render production

The production frontend's default API base is `https://rustylub-auth.onrender.com`. The repository's `render.yaml` defines the Render web service `rustylub-auth`, with `rootDir: backend`, region `frankfurt`, plan `free` and `autoDeploy: true`. A push to the configured Git branch should trigger a Render deploy, but the actual deploy state must be checked in the Render dashboard and at `/health`.

The blueprint does not contain all runtime secrets. Configure the remaining values in the Render service environment, including the Firebase service-account secret file at `/etc/secrets/firebase-service-account.json`, Steam/Discord credentials, RCON settings, Platega credentials and `RUST_STATS_INGEST_SECRET`. Do not place secret values in GitHub Actions `VITE_*` variables or the repository.

Keep `LEGAL_DETAILS_COMPLETE` unset or false until the seller's identity and status, separate purchase offer, acceptance evidence and actual receipt-delivery process are completed and verified. The Render configuration alone does not prove that the flag is disabled in the live service.

## Required server environment

- PORT=8080
- NODE_ENV=production
- FRONTEND_ORIGIN=https://rusty-lub.online
- BACKEND_PUBLIC_URL=https://auth.rusty-lub.online (recommended same-site Cloud Run custom domain)
- FIREBASE_PROJECT_ID=<dedicated Firebase project>
- FIREBASE_SERVICE_ACCOUNT_EMAIL=<Cloud Run runtime service account>
- DISCORD_CLIENT_ID=<Discord application ID>
- DISCORD_CLIENT_SECRET=<Secret Manager mapping>
- DISCORD_REDIRECT_URI=<BACKEND_PUBLIC_URL>/auth/discord/callback
- RCON_PROTOCOL=wss (production requires TLS-protected WebSocket)
- RCON_HOST / RCON_PORT (optional; point to a TLS WebSocket proxy)
- RCON_PASSWORD (Secret Manager mapping; optional for public server status; not used for VIP delivery)
- CARBON_SYNC_SECRET (random secret of at least 32 characters, shared only between Render and the Carbon plugin)
- VIP_DEMO_SECRET (optional random secret of at least 32 characters; enables the private demo-grant endpoint, never expose it to the frontend)
- PLATEGA_API_BASE, PLATEGA_MERCHANT_ID, PLATEGA_PAYMENT_METHOD, VIP_PRICE_RUB
- PLATEGA_SECRET (Secret Manager mapping)
- HOLDBOOST_API_KEY (server-only HoldBoost API key for Discord Boosts)
- VIP_SCHEDULER_SERVICE_ACCOUNT (optional Google service account email for legacy abandoned-order cleanup)
- LEGAL_DETAILS_COMPLETE=true only after seller identity, tax and refund terms are completed and reviewed
- STEAM_API_KEY (optional Secret Manager mapping)

## Cloud Run IAM (alternative deployment)

Use a dedicated runtime service account. Grant only:
- roles/firebaseauth.admin
- roles/datastore.user
- roles/iam.serviceAccountTokenCreator on the runtime service account itself, so Firebase Admin can sign custom tokens through IAM.

Cloud Run must allow unauthenticated invocation for external OAuth callbacks. Application endpoints still validate exact Origin, OAuth state and Firebase bearer tokens where required.

## Alternative Cloud Run deployment

1. Follow docs/MANUAL_STEPS.md to choose the correct Firebase project, create the service account, configure IAM and create Secret Manager entries.
2. First deploy without BACKEND_PUBLIC_URL to create the Cloud Run service and obtain its run.app URL:
   - export GCP_PROJECT_ID, FIREBASE_PROJECT_ID and RUNTIME_SERVICE_ACCOUNT
   - run bash backend/deploy-cloud-run.sh
3. Create a Cloud Run domain mapping for auth.rusty-lub.online. Add the DNS records returned by Google and wait for the certificate.
4. Export BACKEND_PUBLIC_URL=https://auth.rusty-lub.online and run the deploy script again. This makes Steam/Discord callback URLs and OAuth cookies same-site with the frontend.
5. Register the Discord redirect URL exactly as https://auth.rusty-lub.online/auth/discord/callback.
6. Set GitHub Actions Variable VITE_API_BASE_URL to https://auth.rusty-lub.online.

The deployment script accepts secret names, not secret values:
- STEAM_API_KEY_SECRET_NAME
- DISCORD_CLIENT_SECRET_SECRET_NAME
- RCON_PASSWORD_SECRET_NAME
- PLATEGA_SECRET_SECRET_NAME

It maps these Secret Manager versions into Cloud Run without writing secrets to the repository.

## Local checks

- `npm install --prefix backend`
- `npx --yes firebase-tools@latest emulators:exec --only firestore --project demo-rustylub-rules "npm test --prefix backend"` (requires Java 21+; uses only the local demo project and never touches production Firestore)
- `npm start --prefix backend`

The backend test suite includes Firestore Emulator rules tests. A real Steam callback requires a publicly reachable HTTPS URL and the configured Firebase project. Do not treat emulator/unit tests as a substitute for a live end-to-end sign-in.

## Firestore collections and TTL

- users/{uid}
- steamAuthExchanges/{sha256(code)}
- steamOpenIdNonces/{sha256(nonce)}
- discordAuthStates/{sha256(state)}
- discordLinks/{discordId}
- orders/{orderId} — owner-readable Platega order and payment lifecycle.
- paymentRequests/{hash} — checkout idempotency records.
- paymentEvents/{eventKey} — deduplicated provider callback/refund events.
- entitlements/{steam_<SteamID64>} — server-managed VIP Queue Pass state and expiry; older order-keyed records are also supported during migration.
- system/carbonVipBridge — last authenticated Carbon heartbeat.
- vipDemoGrants/{grantId} — audit records for private admin test grants.
- paymentLocks/{uid} — per-user checkout lock with expiry.
- publicStatsConsents/{steamId64} — current publication choice and allowed data categories.
- publicStatsConsentEvents/{eventId} — append-only record of each consent grant or withdrawal.

Configure Firestore TTL on `expiresAt` for `steamAuthExchanges`, `steamOpenIdNonces`, `discordAuthStates` and `paymentLocks`. Application code independently checks expiration; TTL is cleanup only. The scheduler also marks abandoned creating/pending orders expired and releases their per-user payment lock.


## Admin panel (CMS)

`/admin` on the website; the API lives under `/cms/*`. Access: the owner SteamID built into `server.js`, extra owners from `OWNER_STEAM_IDS` (comma separated SteamID64), and users the owner promotes to admin. Owners cannot be banned or demoted. Bans, promo codes and content edits are written to `adminAudit`. IP addresses are kept in the server-only `userAccess` collection (last 20 per user).
