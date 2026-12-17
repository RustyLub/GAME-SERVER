# Firebase → Supabase migration audit

Status: incremental implementation phase. The isolated Steam OAuth2 bridge is implemented and covered by backend tests, but is not configured as a Supabase Auth provider. Firebase remains the production identity and data source until each migration stage is implemented, verified, and explicitly cut over.

## Confirmed project configuration

- Supabase project URL: `https://xmpgtaolfikithgkttye.supabase.co`
- Region: Europe; project status was reported as Healthy.
- Data API enabled.
- Automatic API grants for new tables disabled.
- RLS enabled automatically for new tables.
- Frontend stack: React 19 + TypeScript + Vite.
- Backend: Node.js + Express, deployed separately on Render.
- Admin dashboard: separate Vite app, reuses the site's Firebase Auth instance.
- No Supabase SDK dependency or Supabase client is currently present in the root or backend package manifests.
- The repository contains npm lockfiles (root and backend) and a pnpm lockfile for the admin dashboard; dependency changes must update the correct lockfiles rather than editing package manifests alone.

## Firebase identity and session dependencies

### Frontend

- `src/lib/firebase.ts` initializes Firebase App, Firebase Auth, and the named Firestore database `ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59`.
- `src/lib/api.ts` obtains Firebase ID tokens from `auth.currentUser.getIdToken()` and sends them as Bearer tokens to the Render backend.
- `src/AccountPanel.tsx` listens with `onAuthStateChanged`, exchanges the Steam login response with `signInWithCustomToken`, and calls Firebase `signOut`.
- `src/AccountPanel.tsx` also reads the `orders` collection directly from Firestore (including order history refreshes). These reads must move behind a trusted backend endpoint or a correctly protected Supabase policy before client Firestore access is removed.

### Admin dashboard

- `admin-dashboard/src/lib/firebase.ts` imports the exact Firebase Auth instance from the website.
- `admin-dashboard/src/lib/api.ts` waits for `auth.authStateReady()`, obtains the Firebase ID token, and sends it to the backend.
- `admin-dashboard/src/routes/_authenticated/route.tsx` checks `auth.currentUser`.
- A migration must preserve the shared website/admin session behavior and server-side admin authorization; changing only the site's login component is insufficient.

### Backend authentication

- `backend/src/auth-security.js` validates Firebase ID tokens with revocation checking enabled (`verifyIdToken(token, true)`).
- `backend/src/server.js` uses Firebase Admin Auth for account lookup/creation/update, disabling or re-enabling users, custom claims, and custom-token issuance.
- Steam OpenID verification currently ends in a Firebase custom token. Existing account UIDs use the `steam_<SteamID64>` convention.
- Role claims, disabled/ban state, refresh-token revocation semantics, and stable Steam identity mapping must be carried over. A validly signed token alone is not equivalent to the current Firebase revocation and disabled-user checks.

## Firestore data inventory

The following collection names were confirmed by scanning the current backend entry point, admin routes, and shared Firestore helper modules. Some are nested subcollections; this is an inventory of observed paths, not a claim that every name is a top-level collection.

### Root-level or directly referenced collections

- `adminAudit`
- `adminMessages`
- `adminVipGrants`
- `adminVipRevocations`
- `apiKeys`
- `bans`
- `cmsSiteStateCache`
- `cmsSites`
- `discordBoostDeliveries`
- `discordLinks`
- `entitlements`
- `orders`
- `paymentEvents`
- `paymentLocks`
- `paymentRequests`
- `promoCodes`
- `publicIds`
- `publicStatsConsentEvents`
- `publicStatsConsents`
- `registrationIpBuckets`
- `rustF7Reports`
- `rustStatsEvents`
- `rustStatsMeta`
- `rustStatsPlayers`
- `rustStatsWipes`
- `securityBlockedIps`
- `siteContent`
- `system` (Carbon VIP bridge heartbeat/state document)
- `steamAuthExchanges` (defined by a constant)
- `steamAuthRateLimits` (Firestore-backed rate limiter)
- `steamAuthStates`
- `steamOpenIdNonces`
- `promoCheckRateLimits` (Firestore-backed rate limiter)
- `userAccess`
- `users`
- `versions`
- `punishments`
- `pages`
- `private`
- `privateAccessLogs`
- `privateSecurity`
- `players`
- `pointsHistory`

### Confirmed nested paths

- `cmsSites/{siteId}/privateAccessLogs/{logId}`
- `cmsSites/{siteId}/pages/{pageId}`
- `cmsSites/{siteId}/pages/{pageId}/versions/{versionId}`
- `cmsSites/{siteId}/private/...` (private CMS data)
- `users/{uid}/privateSecurity/access`
- `rustStatsWipes/{wipeId}/players/{steamId64}`
- `players/{playerId}/pointsHistory/{eventId}` (player activity reward history; exact parent usage must be rechecked in the complete stats flow)
- `orders/{orderId}/adminMessages/{messageId}`

Additional collection names may be dynamically constructed or appear in less frequently used modules, scheduled jobs, or external integrations. The backend also passes collection names into shared rate-limiter helpers; the two rate-limit collections above were found by tracing those call sites. This inventory must be reconciled against the complete repository and production data before any export or cutover.

## Existing Firestore security and indexes

- `firestore.rules` permits a user to read their own profile and own orders; profile writes are limited to `customDisplayName`; all other reads/writes are denied.
- `firestore.indexes.json` contains composite indexes for orders by user and creation date, entitlements by status/expiry, orders by status/expiry, and TTL on `privateAccessLogs.expiresAt`.
- The new database must reproduce these access boundaries, query patterns, uniqueness constraints, and TTL/cleanup behavior. Do not expose service credentials to either browser app. Supabase documents that custom OAuth2 providers can be configured on Free, PKCE is enabled by default, and providers can be marked email-optional.

## Critical transaction and consistency paths

The backend uses Firestore transactions and atomic document operations for, at minimum:

- Steam OpenID nonce replay protection and login-state handling.
- Registration IP/account limits and user profile synchronization.
- Public ID uniqueness and user-access history.
- Order/payment state transitions, idempotency, locks, and entitlement fulfillment.
- VIP grants/revocations and expiry state.
- Discord account linking.
- Activity points and points history.
- CMS and private-access security bookkeeping.

These must become PostgreSQL transactions/constraints or equivalent atomic operations. A loose sequence of REST writes is not a safe replacement.

## Steam → Supabase Auth design constraint

Supabase documents custom OAuth2 providers and custom OIDC providers on the Free plan (up to three custom providers). However, Steam's current sign-in flow is OpenID 2.0, not OAuth2 or OIDC. It does not expose the standard OAuth authorization-code token and userinfo endpoints expected by a generic OAuth2 provider, nor OIDC discovery/JWKS.

Therefore the direct configuration `provider: 'custom:steam'` cannot be assumed to work against Steam itself. A compatible bridge must be designed and tested. The likely Supabase Auth path is a server-side OAuth2 bridge that:
1. Starts and verifies the existing Steam OpenID 2.0 flow.
2. Issues short-lived, single-use authorization codes bound to the Supabase callback and PKCE/state requirements.
3. Exposes standards-compliant token and userinfo endpoints for Supabase Auth, including authorization-code exchange and PKCE S256 verification (PKCE is enabled by default for custom providers).
4. Configures the provider with email optional, because Steam identities do not inherently supply an email address.
5. Maps the verified SteamID64 to one stable Supabase Auth user without creating duplicates.
6. Preserves account roles, bans/disabled state, and account linking safely.

A separate custom OIDC issuer that supplies JWTs directly to Supabase Data API is another possible architecture, but that is third-party JWT trust, not the same as creating a Supabase Auth session. It must not be presented as a completed Supabase Auth migration.

## Safe implementation sequence

1. Finish repository-wide and operational inventory, including every scheduled task, admin route, frontend read, Firestore rule/index, and external writer.
2. Define SQL tables, constraints, indexes, RLS policies, TTL/cleanup jobs, and a lossless export/import mapping.
3. Add Supabase client/server dependencies with lockfile updates; keep Firebase operational.
4. Implement and test the Steam-to-Supabase Auth bridge independently before changing browser session code. (Initial isolated bridge implementation and backend tests are now complete; provider configuration and identity mapping remain.)
5. Add server-side Supabase access using a secret key stored only in Render environment; do not put it in Vite variables or source control.
6. Migrate one domain at a time with row counts, uniqueness checks, and read-back comparisons.
7. Move direct browser Firestore reads behind authenticated backend APIs or Supabase RLS.
8. Switch the website and admin dashboard to the same Supabase session and update backend token verification.
9. Run regression tests for Steam login, profile, roles, bans, payments, VIP, promos, stats, points, user/admin logs, CMS, private access, Discord links, F7 reports, and server integrations.
10. Remove Firebase dependencies and production Firebase resources only after an independently verified cutover and explicit approval.

## Implemented additive foundation (2026-12-17)

The first non-destructive schema foundation is now committed at
`supabase/migrations/20261217035221_initial_migration_foundation.sql`
and applied to Supabase project `xmpgtaolfikithgkttye`.

Created backend-only tables:
- `app_users` (linked to `auth.users`, with legacy Firebase UID and Steam identity mapping)
- `user_access`, `bans`
- `orders`, `checkout_locks`, `payment_idempotency`
- `entitlements`
- `activity_points_history`
- `rust_stats_wipes`, `rust_stats_players`

All ten tables have RLS enabled. Browser roles `anon` and `authenticated` have no table privileges; `service_role` has the server-side privileges required for the next implementation stage. The schema currently contains no migrated production rows. Supabase table inspection confirmed the columns, primary keys, foreign keys, unique constraints, indexes, and RLS flags. The migration history contains `initial_migration_foundation`.

This is only the first schema layer, not a Firebase replacement or cutover. It does not yet include all audited collections (CMS, Discord, payment events, promo codes, consent, rate limits, audit/security logs, F7 reports, nested CMS pages/versions, and other operational state). The website, admin dashboard, backend authentication, and Carbon integrations still use the existing Firebase-backed production flow. No Firebase data has been deleted or modified.

The Supabase security check still reports the pre-existing `public.rls_auto_enable()` SECURITY DEFINER function as executable by `anon` and `authenticated`. This function was not created or modified by this migration and was deliberately left untouched.


## Second additive schema layer (2026-12-17)

The operational collection migration is applied and committed as
`supabase/migrations/20261217035410_operational_collections.sql`.

It adds backend-only structures for Discord links and boost delivery, promo codes, payment requests/events, manual VIP grant/revocation history, Steam OpenID nonces and auth states/exchanges, registration and rate-limit buckets, public-stat consents/events, Rust stats events/meta, site content, CMS sites/pages/versions/private data/access logs, per-user private security, blocked IPs, CMS state cache, admin audit/messages, punishments, F7 reports, versions, and API-key metadata.

The second layer preserves original Firebase document identifiers as text where they are legacy identifiers, and uses JSONB payloads as a lossless staging envelope while the exact production export mapping is completed. It does not import data or switch application reads/writes. CMS pages and versions have relational composite keys; CMS access logs have an expiry index to support replacing Firestore TTL cleanup.

Security verification:
- All 31 new tables report RLS enabled.
- `anon` and `authenticated` have no table privileges; `service_role` has server-only access.
- The existing `ensure_rls` DDL event trigger remains enabled.
- The existing `public.rls_auto_enable()` SECURITY DEFINER function now has direct EXECUTE revoked from PUBLIC, `anon`, and `authenticated`; the event trigger continues to invoke it for DDL.
- Supabase security issues query now returns no findings.

The migration history records both `initial_migration_foundation` and `operational_collections`. Repository migration filenames were aligned to those remote version identifiers so the SQL artifacts match the applied migration history.

The schema is still empty (zero migrated application rows). It is a migration target, not a production cutover.


## Steam authentication bridge: verified Supabase capability

The current managed Supabase documentation confirms that Supabase Auth supports custom OAuth2 providers (manual authorization, token, and userinfo endpoint URLs); the Free plan allows up to three custom providers. This is distinct from the November 2026 custom OIDC third-party JWT trust feature. For Rusty.Lub, the intended route is one custom OAuth2 provider, not third-party JWT trust.

The bridge remains necessary because Steam's login protocol in the current backend is OpenID 2.0, not OAuth2/OIDC. The existing Steam verifier in `backend/src/server.js` validates the Steam endpoint, callback URL, signed identity fields, nonce freshness, and Steam's `check_authentication` response. The current callback's return URL is hard-coded to `/auth/steam/callback?state=...`, and its replay protection is stored in Firestore. A safe bridge must adapt the return URL and move state/nonce/code storage to PostgreSQL without weakening those checks.

Planned bridge contract:
- OAuth authorization endpoint on the Render backend starts the verified Steam OpenID 2.0 redirect and binds the Supabase callback URL, OAuth state, and short-lived bridge transaction.
- Steam callback verifies the signed assertion and consumes the matching state exactly once, checks active bans/disabled state, then issues a short-lived single-use OAuth authorization code.
- OAuth token endpoint validates the confidential client and consumes the authorization code atomically.
- UserInfo endpoint resolves the verified SteamID64 and returns a stable `sub`, profile claims, and no fabricated email.
- Supabase Auth then owns the browser session; the backend maps its Supabase UUID to the legacy Firebase UID/SteamID64 and enforces roles, bans, and disabled state from PostgreSQL.

The first bridge runtime implementation is now in place and covered by focused backend tests. Provider configuration and the server-side Supabase identity/session adapter are still outstanding; the current Steam login route must not be switched until both are completed and verified.


## Steam OAuth bridge persistence and first runtime implementation (2026-12-17)

A third additive migration is applied and committed as
`supabase/migrations/20261217035558_steam_oauth_bridge.sql`.

It adds three dedicated backend-only tables:
- `steam_oauth_transactions`: binds Supabase OAuth state, callback URI, and S256 PKCE challenge to a one-time Steam OpenID transaction.
- `steam_oauth_codes`: stores short-lived, single-use authorization codes bound to SteamID64, callback URI, and PKCE challenge.
- `steam_oauth_access_tokens`: stores short-lived opaque bearer-token hashes used by the provider UserInfo endpoint.

All three have RLS enabled, no privileges for browser roles, and service-role-only access.

The first isolated runtime bridge is now committed:
- `backend/src/steam-oauth-bridge.js` implements authorization, Steam callback, token exchange, and UserInfo endpoints under `/auth/steam/oauth/*`.
- `backend/src/server.js` registers the bridge and reuses the existing Steam OpenID signature verifier. The verifier accepts an injected callback URL and nonce-consumption function; the legacy route continues to use its existing Firestore nonce store.
- The bridge stores only hashes of one-time authorization codes and bearer tokens. OAuth state, codes, and Steam OpenID nonces are consumed atomically through Supabase REST operations.
- PKCE S256 is checked at token exchange; client credentials and exact callback URI are validated; active bans are checked both after Steam callback and again at UserInfo.
- `backend/src/steam-oauth-bridge.test.js` covers the authorization-code flow, PKCE rejection, one-time code consumption, callback/client validation, and SteamID64 validation.

The bridge is fail-closed and returns `503 steam_oauth_bridge_not_configured` until its server-side environment variables are supplied. It is not yet configured as a Supabase Auth provider and is not the website's active sign-in route. Firebase remains the production identity source. The current bridge checks active bans through the existing Firestore helper; that dependency must move to PostgreSQL before Firebase can be retired.

Expected Render-only configuration, to be added only after the code and provider setup are reviewed:
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (or the existing legacy `SUPABASE_SERVICE_ROLE_KEY` name)
- `SUPABASE_STEAM_CLIENT_ID`
- `SUPABASE_STEAM_CLIENT_SECRET`
- `SUPABASE_STEAM_REDIRECT_URI` (the exact callback URL shown by Supabase Auth)

No secrets have been added to source control or changed in Render. The Supabase provider has not been created or enabled.

## Current change boundary

Runtime changes are limited to the new bridge module, its focused tests, and the optional registration/injected verifier hooks in `backend/src/server.js`. The legacy Firebase Steam login route, frontend session code, admin dashboard auth, Firebase configuration/data, dependencies, lockfiles, Render settings, and Supabase provider settings remain unchanged. The new bridge is dormant until configured and does not switch production traffic. Do not remove Firebase or switch production traffic until the full identity/session adapter, PostgreSQL data migration, API migration, and regression checks are complete.
