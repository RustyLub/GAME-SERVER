# F7ReportBridge (Carbon)

The plugin forwards Rust F7 reports to the Rusty.Lub backend.

## Install

1. Set `RUST_F7_SERVER_TOKEN` in the Render environment to a random secret of at least 32 characters.
2. Deploy/restart the `rustylub-auth` backend so it reads the secret.
3. Copy `F7ReportBridge.cs` to the server's Carbon plugin directory and load it with Carbon.
4. Open the generated plugin config and set:
   - `WebhookUrl`: `https://rustylub-auth.onrender.com/api/integrations/rust/f7-report`
   - `ServerToken`: exactly the same value as Render's `RUST_F7_SERVER_TOKEN`.

Do not put the token in the website, dashboard, JavaScript, or a public repository config. Keep the token only in Render and the private Carbon plugin config.

The webhook accepts JSON fields `reporterName`, `reporterSteamId`, `targetName`, `targetSteamId`, `subject`, `message`, and `reportType`. New reports are stored in the Firestore collection `rustF7Reports`.

The dashboard endpoints require a moderator/admin/owner session. The webhook itself uses the `X-Server-Token` header and returns HTTP 201 when the report is stored.
