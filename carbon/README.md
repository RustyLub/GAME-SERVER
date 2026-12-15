# Rusty.Lub VIP Queue Pass — Carbon plugin

`RustyLubVipQueue.cs` is the separate Carbon-side bridge for the VIP Queue Pass Beta. It uses Carbon's Rust plugin compatibility API and the server's native queue-skip commands; it does not require an Oxide/uMod server or use `oxide.*` permission commands.

## Installation

1. Place `RustyLubVipQueue.cs` in the Rust server's `carbon/plugins/` directory.
2. In the Render service `rustylub-auth`, create `CARBON_SYNC_SECRET` with a random value of at least 32 characters. Keep it private.
3. Start or reload the plugin once. Carbon creates `carbon/config/RustyLubVipQueue.json`.
4. Set `SharedSecret` in that config to exactly the same value as Render's `CARBON_SYNC_SECRET`. Keep `ApiBaseUrl` as `https://rustylub-auth.onrender.com`.
5. Reload `RustyLubVipQueue` and confirm the startup message in the server console.

The plugin also persists the active recipient list in Carbon's server-side data storage on Shockbyte (`RustyLubVipQueue` data file): SteamID64, order ID and expiry timestamp. On every server restart it reloads those records and reapplies queue access for unexpired passes; expired records are removed. The backend remains the order/expiry source of truth.

The backend only enables the Beta order endpoint while this authenticated plugin has polled recently. The plugin polls every 15 seconds, leases grant/expiry jobs, runs the native Rust queue command, writes the server config and acknowledges each job. Failed jobs are retried by the backend.

## Beta behavior

- Test order record: 180 RUB, `charged: false`. No payment provider is called.
- Each order adds 10 days to the later of the current time or the existing expiry.
- Expiry is queued against the latest entitlement expiry; renewal updates that scheduled date.
- Never paste the shared secret into chat, GitHub, screenshots or a public config file.
