# Supabase fresh-database cutover plan

Status: fresh-database migration selected; Firebase remains active until the cutover is verified.

## Migration policy

The application will start with a clean Supabase database. Existing Firebase Auth users, Firestore profiles, orders, payment history, activity points, wipe statistics, and audit history will not be imported. Every player will create a new account by signing in through Steam after the new login is enabled.

This is an intentional reset, not a data migration. Firebase must remain available during development and testing, but it will not be a source of production data after cutover.

## Current database state

Supabase project `xmpgtaolfikithgkttye` has the three committed schema migrations:
- `20261217035221_initial_migration_foundation`
- `20261217035410_operational_collections`
- `20261217035558_steam_oauth_bridge`

The inspected `app_users`, `bans`, `orders`, and `user_access` tables currently contain zero rows. The schema is backend-only: RLS is enabled and browser roles do not have direct table privileges.

## New-account identity flow

1. Player signs in through Steam OpenID 2.0.
2. The Steam OAuth bridge verifies the Steam assertion and returns the identity to Supabase Auth through the custom OAuth provider.
3. Supabase Auth creates or reuses the Auth user UUID.
4. The backend validates the Supabase access token through the Auth user endpoint, checks that the linked identity is `custom:steam`, and extracts the verified SteamID64 from provider identity data.
5. The backend creates the corresponding `public.app_users` row using the Supabase Auth UUID. SteamID64 and Supabase UUID are unique mappings.
6. The backend checks disabled state and active bans in PostgreSQL. Authorization roles are read from server-controlled database state, never from editable user metadata.

## Implemented groundwork

- Steam OAuth2 bridge runtime and focused tests exist in `backend/src/steam-oauth-bridge.js`.
- `backend/src/supabase-auth.js` now contains a server-side Supabase session verifier, Steam identity extractor, idempotent new-user registry writer, and PostgreSQL ban lookup.
- `backend/src/supabase-auth.test.js` covers provider identity validation, duplicate/malformed identities, new-user mapping, role-preserving profile updates, ban lookup, Auth API failure handling, and project-specific token issuer detection.
- `backend/src/server.js` now has a dormant, opt-in Supabase authentication branch. It activates only when `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) are all present. Supabase-issued tokens are validated against Auth, registered in `app_users`, checked against PostgreSQL bans, and mapped to the existing `steam_<SteamID64>` internal identifier so existing route contracts remain unchanged. The Steam profile endpoint also has a Supabase-specific response path and no longer tries to verify a Supabase token as a Firebase token. Social-link reads and writes now use the `app_users.profile` JSONB field for Supabase sessions; Firebase sessions retain the Firestore path. Admin authorization resolves the configured owner allowlist first and reads non-owner `admin`/`moderator` roles from `app_users` for Supabase sessions. Firebase sessions retain the existing custom-claims/Firestore role path. No production environment variables have been added.
- The adapter is not yet connected to production request authentication. No Supabase Auth provider has been created or enabled, no Render secrets have been changed, and no frontend login flow has been switched.

## Remaining cutover work

1. Finish backend authentication and account/profile endpoints against Supabase Auth and `app_users`.
2. Replace Firestore-backed user, access, ban, order/payment, VIP, promo, Discord, activity-points, Rust-statistics, CMS, security, and audit operations with PostgreSQL operations. Use transactions and unique constraints for payment/idempotency and other atomic workflows.
3. Move website and admin dashboard sessions to the same Supabase Auth client. Remove direct browser Firestore access, including order history.
4. Update Carbon/server integration endpoints without changing their external contract.
5. Run backend, frontend, admin, payment, Steam login, and server integration regression checks against the empty Supabase database.
6. Configure the custom Steam provider and required Render environment variables only after the implementation is ready. These changes require the project owner's explicit participation/approval.
7. Switch production traffic, confirm fresh Steam registrations and core flows, then remove Firebase code and finally disable/delete Firebase resources only after explicit approval.

## User impact at cutover

- All users sign in again through Steam; accounts are recreated automatically.
- Old orders, purchases, activity points, player statistics, and user history are not preserved.
- The project owner remains the owner through the server-side SteamID64 allowlist. Other staff roles must be assigned again in Supabase.
- Existing active bans must be manually recreated in Supabase before launch if they are still required; otherwise the new database starts with no bans.

## Safety boundary

Until the final cutover is verified, Firebase remains untouched and the current production Steam login remains in place. Do not change Render environment variables, Supabase Auth provider settings, or Firebase project settings without explicit approval. Never delete the old Firebase project as part of preparation.
