# Immortalz Gaming

Independent tournament infrastructure. Next.js lives in `apps/web/`; NestJS lives in `apps/api/`. PostgreSQL/Drizzle definitions and migrations stay at `apps/api/lib/db/`, alongside `src/`.

## Local setup

Use Node.js 24 and the pnpm version pinned in `package.json`. From this repository root:

1. Run `pnpm install --frozen-lockfile`.
2. Copy `apps/api/.env.example` to `apps/api/.env` and `apps/web/.env.example` to `apps/web/.env.local`. Never commit local environment files.
3. Choose a local database:
   - Docker: `docker compose -f apps/api/compose.yaml up -d postgres` uses port 5432, matching the API example.
   - Without Docker: `pnpm db:local` starts a native PostgreSQL development server on loopback port 55432. Set the API's `DATABASE_URL` port to 55432. Its data stays in ignored `.local/postgres/`. Ctrl+C stops it; it never installs an OS service or creates system users.
   - An existing local PostgreSQL server also works. Use a dedicated development database.
4. Run `pnpm db:migrate`, then optionally `pnpm db:seed`. The seed is restricted to non-production loopback databases and creates labelled unverified development users, a title, and a team. It creates no login credentials, privileges, wallets, or competitive achievements.
5. Run `pnpm dev`. Web: http://localhost:3000. API readiness: http://127.0.0.1:3001/api/v1/health/ready.

`pnpm dev:api` and `pnpm dev:web` run each app separately. Backend commands run with `apps/api` as their working directory, so `.env` and local storage settings resolve consistently. Next.js reads its server API URL and canonical web origin; Turnkey private credentials stay in the API. Browser code cannot import database/provider secrets.

For custom signup/login and Solana wallets, set `TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, and `TURNKEY_API_PRIVATE_KEY` together in `apps/api/.env`. Leaving all three blank keeps account access unavailable while public pages work. Keep `WEB_ORIGIN` consistent between the apps and the browser hostname. Provider policies, passkey setup, failure recovery and live verification are documented in [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md). Credentials have been deferred by the user; live Turnkey acceptance remains open.

### Run the local app and market smoke test

With a local PostgreSQL database configured above, run `pnpm build` and then `node scripts/local-app.mjs`. Open http://localhost:4300. The launcher applies reviewed migrations, starts the web app and API on loopback ports 4300 and 4301, and stops both on Ctrl+C. Database records persist across restarts. Configured Turnkey sign-in and Solana Devnet trades still require internet access.

In another terminal, run `node scripts/public-watch-smoke.mjs`. It uses a disposable PostgreSQL database, opens a scheduled fixture in Chromium, and exercises buy, sell and confirmation recovery with simulated signing and chain responses. The database role needs permission to create test databases. The test uses installed Chrome on macOS or Windows, Playwright Chromium, or the binary set in `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

## Verification

- `pnpm verify`: both apps' lint, TypeScript, unit/contract checks, generated PostgreSQL constraint tests, and production builds.
- `pnpm test:server`: actual PostgreSQL/NestJS integration checks. Start the local database and set `DATABASE_URL`, or rely on `apps/api/.env`. The suite refuses production/non-loopback targets. Auth/competition tests create and drop only a generated disposable local database; the infrastructure suite inserts labelled records in the configured development database. The local role must be able to create test databases. It preserves private test files in ignored `.local/test-media-*`; use disposable development databases for tests.
- `pnpm smoke`: starts compiled API/Next.js verification servers on ports 3101/3100 and runs headless browser checks for the full web → API → database connection, public/access-required routes, mobile overflow, keyboard skip navigation, and browser errors. A running local PostgreSQL database and installed Chrome (Windows default path) or Playwright Chromium are required. Override the browser binary with `PLAYWRIGHT_CHROMIUM_EXECUTABLE` if necessary. The temporary web/API processes are stopped afterward.
- `pnpm --filter @immortalz/api db:check`: migration-history consistency.
- `pnpm smoke:auth`: custom auth/account UI and actual Next.js cookie gateway checks against a loopback-only upstream fixture on ports 3200/3201. Includes code entry, recovery, mobile layout, origin/body/endpoint restrictions, token isolation, cookie flags and logout. This does not establish live Turnkey delivery, passkey enrollment or wallet creation.
- `pnpm smoke:catalogue`: full production Next/Nest/PostgreSQL catalogue/profile rehearsal in a disposable local database, with test-only initial sessions. Covers draft/publication/archive, player handles, staff review, history and responsive/permission/BFF boundaries. It does not establish live Turnkey acceptance.
- `pnpm smoke:teams`: real Next/Nest/PostgreSQL team/invitation/ownership/join/readiness workflows on ports 3500/3501, with disposable local data and synthetic initial sessions. It checks the loaded responsive UI and authority/BFF boundaries, not live Turnkey.
- `pnpm --filter @immortalz/api test:e2e --runInBand`: HTTP scaffold check with a database override. This does not prove a real PostgreSQL connection.

The GitHub Actions workflow runs the checks against PostgreSQL 17, applies migrations, repeats seeding, and runs the real server suite. Hosted CI execution is separate from local verification evidence.

## Build and runtime

`pnpm build` creates `apps/api/dist/` and `apps/web/.next/`. The API build preserves `src/` and `lib/` under `dist/`, packages SQL/Drizzle metadata, and runs with `pnpm --filter @immortalz/api start:prod`. Apply compiled migrations separately using `pnpm --filter @immortalz/api db:migrate:prod`; startup never pushes or migrates the schema.

Run jobs with `pnpm --filter @immortalz/api worker` locally or `worker:prod` for the compiled process. The worker processes eligibility fact changes, priority broadcast shutdown, registration/offer expiry, notification delivery/reminders, inactivity checks and private audit-media retention. On-chain publication remains deferred. Jobs use leases, bounded retries and unique effect keys. Handlers must reconcile provider timeouts and use provider deduplication; a database lease alone does not guarantee exactly-once external delivery.

Production requires `NODE_ENV=production`, an HTTPS `WEB_ORIGIN`, private `STORAGE_DRIVER=s3`, `STORAGE_BUCKET`, `STORAGE_REGION`, optional HTTPS `STORAGE_ENDPOINT`, a certificate-verified PostgreSQL URL, and appropriate server IAM permissions. The bucket must block public ACLs/policies and report a non-public bucket policy; startup checks that configuration. Runtime principals and storage grants come from server identity adapters, not client headers.

Use `sslmode=verify-full` in production `DATABASE_URL`; insecure database TLS configuration is rejected. S3 startup needs permission to read the bucket public-access block and policy status, in addition to object read/write/delete. Live S3/IAM verification is a deployment gate; local integration checks exercise the filesystem adapter and unit checks exercise the S3 privacy prerequisite.

Liveness is `/api/v1/health/live`; readiness checks PostgreSQL. API errors include a request ID and UTC timestamp without database/provider details. Logs exclude headers, request bodies, query strings, and provider payloads. Never log raw credentials in feature handlers.

## Delivery boundaries

Phase 3 establishes responsive layouts, API validation/configuration, private storage, audit/idempotency/jobs, and repeatable tooling. Phase 4 implements custom email-code/passkey/recovery screens, server-verified identities, revocable sessions, account profile/wallet states, and Solana wallet provisioning/reconciliation. Its real-provider gate remains open until Turnkey credentials and a live rehearsal are available. Test fixtures are isolated from runtime; no production authentication bypass or mock privileged user is present. Phase 5 implements scoped staff/owner checks, approved organisations/title authorisations, match-role conflicts and two-person privileged recovery. Its local tests do not close the deferred Phase 4 live-provider dependency. Tournament operations and off-chain awards now have application workflows; live-provider and Solana publication acceptance remain deferred.

The former API nested Git metadata and tooling were preserved locally in `.local/repository-backups/` when the workspace was consolidated. Application code now belongs to the root repository. The build board remains local and excluded through `.git/info/exclude`; it is not a CI input or published asset.

Product scope: `PRD.md`. Operations: `docs/TOURNAMENT_OPERATIONS.md`. Database/lifecycles: `docs/DATABASE_DESIGN.md`. Custom authentication: `docs/AUTHENTICATION.md`.

## Administration

The staff control room is `/admin` in `apps/web`, with a separate layout from public/player routes. It requires an explicit platform grant and a verified registered passkey. Authorised managers can assign/revoke scoped staff permissions; the audit view records these changes. `/admin/governance` handles organisation approval/title access, event staff, match assignments and two-person recovery review. `/organiser` limits organisation/event management to the current owner or scoped staff. Independent review uses current team membership and locked match rosters; platform management does not imply score or broadcast authority. Initial administrator setup uses the controlled `admin:bootstrap` command. See [the admin workspace guide](docs/ADMIN_WORKSPACE.md) for setup boundaries and remaining work. `pnpm smoke:admin` verifies the production UI/BFF with a virtual authenticator and an isolated upstream fixture; it is not a live Turnkey test.


## Titles and competitive profiles

`/games` exposes published title metadata and the signed-in player's separate profiles. `/admin/games` manages titles with explicit `titles:manage`; `/admin/profiles` and `/organiser/profiles` review submitted handles with scoped `profiles:confirm` (approved organisation owners can review their authorised titles). All privileged actions require fresh passkey verification. Grant the new capabilities through controlled staff management; signup never supplies them.

Publish reviewed roster, lineup, substitute, active-member, format and capacity defaults before players can select a title. Archived titles retain existing profile/history access. Manual confirmation is an internal Hiosis decision, not external game-account verification. Results/eligibility/awards on profiles are projections of existing platform records; later phases implement their operational producers. See [docs/CATALOGUE_PROFILES.md](docs/CATALOGUE_PROFILES.md) for permissions and operating steps. The live Turnkey dependency remains deferred.

## Teams and readiness

Players create and manage title-specific teams at `/teams`; stable public profiles live at `/teams/:id`. `/readiness` explains individual preparation/championship requirements, and team controls show member blockers. Staff publish immutable requirements and review readiness cases/allowed roster substitutions at `/admin/eligibility` or their scoped `/organiser/eligibility`. Platform publishing requires explicit `eligibility:manage` plus `admin:access` and trusted passkey verification. See [docs/TEAMS_ELIGIBILITY.md](docs/TEAMS_ELIGIBILITY.md) for transaction guards, activity hooks and the remaining later-phase consumers.

## Tournaments and admissions

`/competitions` now provides tournament drafts, moderated publication, roster applications and organiser admission decisions. See [docs/COMPETITIONS_ADMISSIONS.md](docs/COMPETITIONS_ADMISSIONS.md) for current implementation and the explicit remaining P09/P10 gates. `pnpm smoke:competitions` rehearses production Next/Nest against a disposable local database with synthetic initial sessions. No game integration or live Turnkey acceptance is implied.

## Draws and match operations

`/operations` provides recorded draw previews/publication, public schedules and protected match-day controls. See [docs/MATCH_OPERATIONS.md](docs/MATCH_OPERATIONS.md) for actor permissions, private-room key setup and remaining baseline gates. `pnpm smoke:operations` runs the production browser/database rehearsal with synthetic initial sessions.

## Reviews and spectator delivery

`/reviews` provides participating-team appeals and scoped staff review/correction-draft controls. `/operations` also supports previewed replacement of unstarted draws. `/broadcast` previews an approved screen feed and publishes through LiveKit when server configuration is present; `/broadcast/watch/:matchId` is a limited anonymous playback page. See [docs/REVIEWS_BROADCAST.md](docs/REVIEWS_BROADCAST.md) for permissions, worker/webhook setup, shutdown bounds and real-provider acceptance.

Run `pnpm smoke:reviews` after both builds for the local production Next/Nest/PostgreSQL rehearsal. Historical verified results, initial sessions and the browser capture stream are explicit test fixtures. Actual result publication/rebuilding and correction replay workflows are now implemented. The separate `smoke:mvp` rehearsal exercises these producers. Actual LiveKit capture-to-viewer/capacity acceptance remains open.

## Public tournaments and match pages

Browse `/tournaments`, open `/tournaments/:id`, and share `/matches/:id`. Existing `/broadcast/watch/:id` links render the same lasting match view. The Arena now previews published events. Anonymous views include safe schedules, roster rules, verified result/progression consumers and tournament-scoped standings; private operational data stays in protected APIs.

See [docs/PUBLIC_COMPETITIONS.md](docs/PUBLIC_COMPETITIONS.md) for visibility, privacy, stream/replay behaviour and inherited P14/P16 acceptance gates. `pnpm smoke:public` runs the production browser/database rehearsal after both builds. Its historical results, initial sessions and stream states are explicit fixtures, not real game capture or LiveKit delivery acceptance.

## Results, progression and local MVP operations

`/results` separates assigned auditor entry/submission from independent verification. Verified series resolve future participants, create audited tiebreaks when needed and publish finals; `/reviews` applies versioned corrections with explicit downstream replays. `/seasons/:id` shows published official tables. `/notifications` provides the private inbox, preferences and delivery state. Team controls manage inactivity/reactivation; `/records` issues attributable off-chain awards from verified finals.

See [docs/MVP_WORKFLOWS.md](docs/MVP_WORKFLOWS.md) and [docs/LAUNCH_RUNBOOK.md](docs/LAUNCH_RUNBOOK.md) for rules, commands and deferred acceptance. `pnpm smoke:mvp` exercises production UI/API/database score, final, award and history paths with synthetic initial identities. `pnpm smoke:backup` rehearses an encrypted disposable PostgreSQL dump/restore using compatible client utilities. These checks do not establish real Turnkey, LiveKit, Resend, production storage, Solana publication or deployed recovery/availability.

[docs/ACCEPTANCE_STATUS.md](docs/ACCEPTANCE_STATUS.md) maps all 35 PRD acceptance criteria to local checks and deferred operational evidence.

### Test with a second device on the LAN

On macOS, use the Mac's Bonjour name and Wi-Fi IPv4 address (for example, `scutil --get LocalHostName` and `ipconfig getifaddr en0`). With local PostgreSQL running and both apps built, generate the certificate once and start the listener:

```sh
sh scripts/lan-certificate.sh macbook-pro.local
node scripts/local-app.mjs --lan macbook-pro.local 192.168.1.91
```

Substitute your hostname and address. Share only the public `Immortalz-LAN.cer` under `.local/lan/<hostname>/` with the testers. Install and trust it on each device, then open the printed HTTPS hostname on the same Wi-Fi. The certificate is valid for 89 days. The LAN launcher uses the configured local database and a separate loopback API on port 4311. Stop it with Ctrl+C. Remove the test CA from devices when finished.
