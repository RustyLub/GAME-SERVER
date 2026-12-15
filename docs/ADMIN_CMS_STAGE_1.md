# CMS Stage 1 — Firestore and API contract

This CMS is an extension of the existing React/Vite website and the existing Express/Firebase Admin backend. It does not create another Firebase project, authentication provider, Express service or game-server plugin.

## Identity and authorization

- Steam OpenID is still verified by `backend/src/server.js`.
- The browser signs in with the existing Firebase Custom Token and sends its Firebase ID token as `Authorization: Bearer <idToken>`.
- The CMS backend derives the SteamID64 only from the verified Firebase UID `steam_<SteamID64>`. A SteamID supplied in a request body is never used as identity.
- The existing project owner SteamID remains the owner. Additional access can be granted through `ADMIN_WHITELIST` or Firestore `admins/{SteamID64}`.
- `ADMIN_WHITELIST` accepts comma/semicolon/space separated entries. An entry can be `7656119xxxxxxxxxx` (administrator by default) or `7656119xxxxxxxxxx:moderator`.
- Firestore admin document example:

```json
{
  "role": "administrator",
  "active": true,
  "displayName": "Rusty.Lub Admin"
}
```

Allowed roles: `owner`, `administrator`, `moderator`. Moderators can authenticate and open the CMS dashboard, but Stage 1 server and wipe endpoints are restricted to owner/administrator.

## Collections

### `servers/eu-medium`

```json
{
  "name": "Rusty.Lub EU Medium",
  "address": "202.36.95.233",
  "port": 26536,
  "mode": "Vanilla x1",
  "mapType": "Procedural",
  "teamLimit": 12,
  "slots": 200,
  "region": "Europe",
  "battleMetricsId": "54724752",
  "rustMapsUrl": "https://rustmaps.com/map/3750_1016260499",
  "rustMapsImageUrl": "https://content.rustmaps.com/maps/291/ad65666e9dc347d1a93d9c5c99f72839/map_icons.png",
  "enabled": true
}
```

The public API maps this backend document to the existing public-site server shape (host/address, maxPlayers, rates, map, teamLimit and BattleMetrics ID). The static values remain as fallback if the backend URL is not configured or the public config request is temporarily unavailable.

### `wipes/{wipeId}`

```json
{
  "serverId": "eu-medium",
  "type": "global",
  "scheduledAt": 1799344800000,
  "timezone": "Europe/Moscow",
  "status": "scheduled",
  "isNext": true,
  "createdBy": "7656119xxxxxxxxxx"
}
```

- `type=global`: wipe with blueprint reset.
- `type=map`: map wipe; blueprints remain.
- `scheduledAt` is a Unix timestamp in milliseconds. Date/time inputs are interpreted as Moscow wall-clock time (UTC+3) on the server, not in the browser's timezone.
- Exactly one earliest upcoming wipe with status `scheduled` or `postponed` is marked `isNext=true`. Completing or deleting the next wipe recalculates the flag. A postponed wipe remains visible at its new date.
- Status values: `scheduled`, `completed`, `postponed`.

## API

All admin endpoints are mounted under `/api/admin` and require a verified Firebase bearer token plus an active owner/admin identity.

- `GET /api/admin/dashboard`
- `GET /api/admin/server`
- `PUT /api/admin/server`
- `GET /api/admin/wipes`
- `POST /api/admin/wipes`
- `PUT /api/admin/wipes/:id`
- `DELETE /api/admin/wipes/:id`
- `GET /public/site-config` — public read-only site configuration, no auth required.

The server form currently fixes the network identity to the existing EU Medium server. The server IP must be a valid IPv4 address, port 1–65535, team limit 1–12, slots 1–500, BattleMetrics ID numeric, and RustMaps URLs HTTPS.

## Deployment

1. Set backend `ADMIN_WHITELIST` in the existing backend hosting environment if additional admins are required. The current owner does not need to be added again.
2. The frontend reuses the same default backend origin as the existing Steam/account flow (`https://rustylub-auth.onrender.com`). Set `VITE_API_BASE_URL` only when intentionally overriding that origin (no path suffix).
3. Deploy the backend and static frontend using the existing deployment pipelines.
4. Deploy the added Firestore indexes from `firestore.indexes.json`.
5. Sign in through the existing Steam flow, then open `/admin`.

The Firestore security rules continue to deny browser writes to all server, wipe and admin documents. Only Firebase Admin in the trusted backend writes these collections. Do not loosen the catch-all deny rule to make CMS requests work.
