# Rusty.Lub — GAME-SERVER

Bilingual public website for the Rusty.Lub Rust server network. The server catalog is driven by a shared configuration; EU Medium is the network's first listed server.

- Target production domains: https://rusty-lub.online and https://rusty-lub.ru (independent access, no cross-domain redirect).
- Current live hosting: GitHub Pages serves the `.online` domain only until the dual-domain Cloudflare migration is activated.
- Repository: https://github.com/RustyLub/GAME-SERVER
- Frontend hosting: GitHub Pages interim deployment; a manual Cloudflare Pages workflow is prepared for both domains.
- Frontend: React 19 + TypeScript + Vite 8
- Trusted backend: Firebase Hosting auth proxy → Node.js + Firebase Admin on Google Cloud Run

## Current game server — EU Medium

| Setting | Value |
| --- | --- |
| Server | Rusty.Lub EU Medium |
| Address | 202.36.95.233:26536 |
| Console command | client.connect 202.36.95.233:26536 |
| Region | Europe |
| Mode | Classic Vanilla x1 |
| Map | Procedural |
| Slots | 200 |
| Team limit | 12 |
| Wipe | First and third Thursday of each month |

Gameplay follows the classic Vanilla x1 ruleset; community and administration integrations are kept separate from gameplay balance.

## Website features

- Russian and English route sets with language switching.
- Configuration-driven server directory with dedicated Russian/English detail routes for each listed server.
- Server connection address, Steam connect link, live status indicator and wipe schedule.
- Server, wipe, rules, support, privacy, terms, account, account-linking, store and leaderboard pages.
- Steam OpenID sign-in with server verification and Firebase Custom Tokens.
- Discord account linking through server-side OAuth2.
- Owner-scoped Firestore profile and read-only order history.
- VIP Queue Pass Beta creates a 180 ₽ test order without charging money, grants the native Rust queue-skip right for 10 days through a separate Carbon bridge plugin, extends an existing expiry by 10 days, and automatically queues expiry. Live Platega checkout is disabled in this branch.
- Player leaderboard remains “Скоро” until a trusted game statistics source is connected.
- Route prerendering, sitemap, robots, canonical URLs and separate RU/EN OG artwork.

## Adding another network server

Add a new entry to the `servers` array in `src/config/site.ts` with a unique `id` and URL-safe `slug`. The catalog, server detail route, Russian/English prerendered pages, metadata and sitemap entries are generated from that list. Keep `statusAvailable: false` until the public status API has been extended to return that specific server; the current status endpoint is for EU Medium only. The current wipe calculator uses the network's first-and-third-Thursday Moscow-time schedule.

## Local checks

Requirements: Node.js 24.12+ and npm for the frontend; Cloud Run backend runtime remains Node.js 22+. Java 21+ is needed for local Firestore Emulator tests.

- npm install
- npm run build
- npm run verify:release
- npm run test:config
- npm audit --audit-level=moderate
- npm audit --prefix backend --audit-level=moderate
- npm install --prefix backend
- npx --yes firebase-tools@15.37.0 emulators:exec --only firestore --project demo-rustylub-rules "npm test --prefix backend"
- bash -n backend/deploy-cloud-run.sh
- bash -n backend/deploy-auth-hosting.sh

## Deployments

Pushes to main run `.github/workflows/deploy-pages.yml`. CI builds and verifies both domain-specific metadata variants, checks Cloudflare routing middleware, type-checks the frontend, validates backend syntax, runs backend and Firestore tests, and deploys the interim GitHub Pages `.online` endpoint. After Cloudflare project setup and GitHub secrets are ready, `.github/workflows/deploy-cloudflare-pages.yml` can be run manually to deploy the shared dual-domain project.

The static frontend and backend are separate deployments. The public `auth.rusty-lub.online` endpoint is a dedicated Firebase Hosting site that rewrites requests to the Cloud Run service. Steam/Discord callbacks, Firebase Admin and privileged Carbon bridge actions never run in GitHub Pages.

For a backend deployment without Google Cloud Billing, the repository also includes a Render Blueprint (`render.yaml`) and a Russian setup guide at `docs/STEAM_LOGIN_RENDER.md`. This is an alternative hosting path for the existing Steam/Firebase backend; Render Free is intended for initial testing and has cold starts. Cloud Scheduler/VIP reconciliation is not automatically migrated.

## Domain

GitHub Pages accepts one configured custom domain and cannot independently serve both apex domains without redirect behavior. The final no-redirect setup uses one Cloudflare Pages project attached to both apex domains; its Pages middleware keeps canonical, Open Graph, sitemap and robots URLs on the requested hostname. The current GitHub Pages `.online` configuration is an interim endpoint only. See `docs/MANUAL_STEPS.md` for the Cloudflare migration and DNS-preservation procedure.

## Firebase configuration

The existing Firebase Web App for project `rustylub` is configured as the frontend default. The API origin remains intentionally blank until the Firebase Hosting auth proxy and its custom domain are deployed; account sign-in and live server status stay disabled until then. Add both website domains to Firebase Authentication authorized domains.

## Security and secrets

Root `.env.example` and `backend/.env.example` contain the existing public Firebase Web App configuration and non-secret deployment defaults. Firebase Web App config and `VITE_API_BASE_URL` are public client values. Firebase Admin identity, Steam/Discord credentials, the Carbon bridge shared secret and RCON password stay in the backend host's secret environment. Never place secrets in VITE_ variables or source control.

## Manual actions

Some steps require the project owner: supplying the original `IMG_0512.jpeg` brand asset, reusing the existing Firebase project `rustylub` without rotating its Web App config, confirming Authentication and Firestore, backing up existing data/rules before publishing any rule changes, configuring Google Cloud IAM/Cloud Run and the Firebase Hosting auth proxy, creating Discord application credentials and configuring the Carbon bridge secret, enabling WebRCON, migrating both DNS zones without losing mail/game/auth records, and completing seller details for legal pages. They are listed in `docs/MANUAL_STEPS.md`.

