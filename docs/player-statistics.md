# Rusty.Lub player statistics

The player leaderboard uses real game-server events. The Carbon plugin does not change gameplay; it reports player activity to the backend.

## Collected data

- PvP kills and player deaths
- Playtime, measured from connect/disconnect and periodic server-save checkpoints
- Total gathered resource amount
- Separate current-wipe and lifetime totals
- A historical leaderboard for each recorded wipe

Data collection starts when the plugin is installed. Historical statistics from before installation cannot be reconstructed.

## Backend secret

Create a long random secret and store it in Google Secret Manager. Do not put the value in Git, website environment variables, or public plugin source.

\`\`\`bash
openssl rand -hex 32
gcloud secrets create rusty-lub-rust-stats-ingest --replication-policy=automatic
printf '%s' "$RUST_STATS_INGEST_SECRET" | gcloud secrets versions add rusty-lub-rust-stats-ingest --data-file=-
\`\`\`

Grant the Cloud Run runtime service account access to this secret:

\`\`\`bash
gcloud secrets add-iam-policy-binding rusty-lub-rust-stats-ingest \\
  --member="serviceAccount:$RUNTIME_SERVICE_ACCOUNT" \\
  --role="roles/secretmanager.secretAccessor"
\`\`\`

When running \`backend/deploy-cloud-run.sh\`, set:

\`\`\`bash
RUST_STATS_INGEST_SECRET_SECRET_NAME=rusty-lub-rust-stats-ingest
\`\`\`

The deploy script maps the secret to the backend environment variable \`RUST_STATS_INGEST_SECRET\`.

## Carbon plugin installation

1. Deploy the backend and note its HTTPS public URL (the same base URL used by \`VITE_API_BASE_URL\`).
2. Copy \`carbon/RustyLubPlayerStats.cs\` to the server's Carbon plugins directory.
3. Load it from the server console:

   \`\`\`text
   c.load RustyLubPlayerStats
   \`\`\`

4. Open the generated plugin configuration, usually \`carbon/config/RustyLubPlayerStats.json\`.
5. Set \`Stats API endpoint\` to \`https://YOUR-BACKEND-URL/internal/rust-stats/event\`.
6. Set \`Ingestion secret\` to the exact same secret stored in Secret Manager.
7. Reload the plugin with \`c.reload RustyLubPlayerStats\`.

The plugin keeps a local persistent delivery queue and retries events when the backend is temporarily unavailable. Gathered resources are batched per player and sent about every five minutes (or during server saves) to avoid sending a request for every resource tick.

## Wipe periods

The plugin watches the Rust \`OnNewSave\` hook. It classifies a new period as Global when the Moscow date is the 7th; other new saves are classified as Map wipes. This matches the current Rusty.Lub schedule (7th and 24th).

If a wipe is moved to another date or the hook did not fire, an administrator can start a period manually from server console or RCON:

\`\`\`text
rustylubstats.startwipe global
rustylubstats.startwipe map
\`\`\`

Run only one command for a wipe. The plugin suppresses duplicate starts within ten minutes.

## Public API

- \`GET /public/player-stats?scope=current&sort=kills&limit=50\`
- \`GET /public/player-stats?scope=alltime&sort=playtimeSeconds&limit=50\`
- \`GET /public/player-stats/wipes\`
- \`GET /public/player-stats?scope=current&wipeId=WIPE_ID&sort=pvpKills\`

Supported sort keys: \`kills\`, \`deaths\`, \`pvpKills\`, \`playtimeSeconds\`, \`resourcesGathered\`.

The backend stores lifetime aggregates in \`rustStatsPlayers\`, per-wipe aggregates in \`rustStatsWipes/{wipeId}/players\`, and idempotency records in \`rustStatsEvents\`. Firestore client rules deny direct public writes; all writes go through the authenticated backend endpoint.
