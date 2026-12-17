# Rusty.Lub database backup and recovery

This repository is public. Database exports, Auth records and Storage objects are encrypted with age before they are uploaded as GitHub Release assets. No plaintext database archive is committed.

## Included data

- Full PostgreSQL public schema: application registrations/profiles, Rust statistics, F7 reports, orders, clan data, audit records and other public tables.
- Supabase Auth users and linked identities (including password hashes). These are highly sensitive and exist only inside the encrypted archive.
- Firebase Auth users, custom claims and provider metadata, plus every document in the configured Firestore database, including nested subcollections.
- Storage bucket metadata and all object bytes.
- Supabase migration files and a backup manifest.

Active sessions, refresh tokens and one-time token tables are excluded; users may need to sign in again after recovery. OAuth provider secrets, SMTP, redirect configuration, project API keys and other dashboard-level settings must be reconfigured separately.

## Non-secret configuration

The backup workflow reads public project settings from `config/database-backup.json`:

- Supabase project ID and URL
- Firebase project ID and Firestore database ID
- Public age recipient (currently empty until encryption is configured)
- Encrypted release retention count

This file must contain only non-secret settings. Do not put database passwords, Supabase secret/service-role keys, Firebase service-account JSON, Firebase password-hash parameters or the private age identity in it. The daily schedule is paused; the workflow can be run manually after credentials and encryption are configured.

## Required GitHub Actions secrets

Create these under repository Settings → Secrets and variables → Actions:

| Name | Value |
|---|---|
| SUPABASE_DB_URL | Direct PostgreSQL connection URI for the source project |
| SUPABASE_URL | Source project URL |
| SUPABASE_SECRET_KEY | Source Supabase secret/service-role key |
| AGE_IDENTITY | Private age identity; keep a second offline copy |
| FIREBASE_SERVICE_ACCOUNT_JSON | JSON contents of a service-account key with Firebase Auth and Firestore read access |
| FIREBASE_HASH_CONFIG (only if Firebase users have password hashes) | JSON with algorithm, key, saltSeparator, rounds and memoryCost from Firebase Authentication password-hash settings (sensitive; only needed if exported users contain password hashes) |
| AGE_RECIPIENT (variable) | Public age recipient corresponding to the private identity |

Generate the key pair on a trusted computer with `age-keygen -o rustylub-backup.agekey`, then print its public recipient with `age-keygen -y rustylub-backup.agekey`. Keep the private identity offline and never commit it. Store its contents in AGE_IDENTITY; put only the public recipient in the `ageRecipient` field of `config/database-backup.json`.

The current backend uses Firebase project `rustylub` and named Firestore database `ai-studio-rustylub-2e66bd8d-85dd-4eba-bb83-f354ddc97d59`. The backup workflow is configured to export that database recursively.

Also create these separate restore-target secrets after provisioning an empty recovery project and its named Firestore database:

| Secret | Value |
|---|---|
| RESTORE_DB_URL | Direct PostgreSQL URI for the recovery Supabase project |
| RESTORE_SUPABASE_URL | Recovery Supabase project URL |
| RESTORE_SUPABASE_SECRET_KEY | Recovery Supabase secret/service-role key |
| RESTORE_FIREBASE_SERVICE_ACCOUNT_JSON | Service-account JSON with Auth/Firestore write access on the recovery Firebase project |
| RESTORE_FIREBASE_PROJECT_ID | Recovery Firebase project ID |
| RESTORE_FIRESTORE_DATABASE_ID | Name of the Firestore database created in the recovery project |

## Schedule and pre-change backup

The daily schedule is currently paused. Once all required secrets are configured and a successful test backup has been completed, the daily schedule can be re-enabled. Before a planned database/schema change, open Actions → Encrypted database backup → Run workflow, enter a reason, and wait for success before applying the migration or changing production data. The retention count is read from `config/database-backup.json`. PostgreSQL dumps are transactionally consistent within that database; Firebase/Firestore and Storage are exported in separate steps, so this is not a single cross-service point-in-time snapshot. Avoid bulk writes during a backup window.

The current database migrations are run manually, so this workflow cannot automatically intercept every Supabase SQL/MCP change. The operator must trigger the pre-change backup first.

## Recovery

Create a new/empty Supabase project and a Firebase project with the named Firestore database first. Set all RESTORE_* target secrets to those replacement projects. Then run Restore encrypted database backup with the exact release tag and the confirmation phrase shown in the workflow. Supabase Auth users/identities are restored first, followed by the public schema/data; Firebase Auth users/claims and recursive Firestore documents are restored next; Storage objects are restored last.

Do not point the restore workflow at the only production database unless you deliberately accept replacement of objects in the public dump. Test on a replacement project first. Verify login, profile mapping, F7 reports, public stats, clan logos, orders and admin access before changing application environment variables.

## Current inventory

The project inventory at setup time showed 50 public tables, 3 Auth users, 3 Auth identities, one public clan-logos bucket and zero Storage objects. These counts are an initial inventory, not proof of a successful backup.

Supabase database dumps do not contain Storage object bytes, which is why the workflow exports them separately. Restore does not clone Edge Functions, project-level secrets, Firebase/Supabase OAuth provider configuration, SMTP, custom domains or external integrations. Firebase password-hash settings are required only if the Firebase export contains password hashes; the backup fails closed if hashes are present but FIREBASE_HASH_CONFIG is absent. Obtain the source hash parameters in Firebase Console → Authentication → Users → Password hash parameters. Normalize them into JSON keys algorithm, key, saltSeparator, rounds and memoryCost before storing the secret. Keep an offline copy of the age identity: without it, encrypted archives cannot be recovered. Perform a restore drill periodically.