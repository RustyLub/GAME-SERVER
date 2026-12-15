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
- POST /vip/order — creates an idempotent 180 RUB Beta test order; no payment provider is called and no money is charged. Requires Firebase bearer token and an online Carbon bridge.
- GET /internal/carbon/jobs — leases pending grant and due expiry jobs to the authenticated Carbon plugin.
- POST /internal/carbon/ack — accepts a lease-bound result from the Carbon plugin and updates entitlement/order state.

VIP Queue Pass is currently in Beta mode. The backend creates a test-only order for 180 RUB, records `charged: false`, and never calls Platega or any other payment provider. Each order extends the player's existing expiry by 10 days (or starts from the current time if no pass is active). Firestore stores the entitlement and delivery queues. A separate Carbon plugin polls the authenticated job API, applies the native Rust queue-skip command, persists `users.cfg`, and acknowledges the job. It also keeps a local Shockbyte Carbon data record for each active recipient (SteamID64, order ID and expiry) and restores unexpired queue access after a server restart. The backend schedules expiry and the plugin removes the queue-skip right when the latest expiry is reached. The old Platega checkout, callback route and legacy RCON scheduler endpoint are disabled in this branch.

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

The blueprint does not contain all runtime secrets. Configure the remaining values in the Render service environment, including the Firebase service-account secret file at `/etc/secrets/firebase-service-account.json`, Steam/Discord credentials, RCON settings, `CARBON_SYNC_SECRET` and `RUST_STATS_INGEST_SECRET`. Do not place secret values in GitHub Actions `VITE_*` variables or the repository.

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
- RCON_PASSWORD (Secret Manager mapping; used by the optional live server-status endpoint)
- CARBON_SYNC_SECRET (secret of at least 32 bytes, shared only between the backend and `RustyLubVipQueue.cs`; never commit it)

- STEAM_API_KEY (optional Secret Manager mapping)

The Beta order price is fixed in backend code at 180 RUB for display and test records only. It is not a payment and does not trigger a charge.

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
- vipOrders/{orderId} — Beta test order record with `charged: false`.
- vipBetaRequests/{hash} — idempotency records for test-order creation.
- vipEntitlements/{steamId64} — server-managed VIP Queue Pass state and expiry.
- vipDeliveryQueue/{orderId} — Carbon grant jobs with retry leases.
- vipExpiryQueue/{steamId64} — scheduled Carbon expiry jobs.
- publicStatsConsents/{steamId64} — current publication choice and allowed data categories.
- publicStatsConsentEvents/{eventId} — append-only record of each consent grant or withdrawal.

Configure Firestore TTL on `expiresAt` for `steamAuthExchanges`, `steamOpenIdNonces` and `discordAuthStates`. Application code independently checks expiration; TTL is cleanup only. Carbon job leases are retried after their lease expires.

