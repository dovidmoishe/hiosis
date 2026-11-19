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

## Verification

- `pnpm verify`: both apps' lint, TypeScript, unit/contract checks, generated PostgreSQL constraint tests, and production builds.
- `pnpm test:server`: actual PostgreSQL/NestJS integration checks. Start the local database and set `DATABASE_URL`, or rely on `apps/api/.env`. The suite refuses production/non-loopback targets and inserts labelled test records. It preserves private test files in ignored `.local/test-media-*`; use disposable development databases for tests.
- `pnpm smoke`: starts compiled API/Next.js verification servers on ports 3101/3100 and runs headless browser checks for the full web → API → database connection, public/access-required routes, mobile overflow, keyboard skip navigation, and browser errors. A running local PostgreSQL database and installed Chrome (Windows default path) or Playwright Chromium are required. Override the browser binary with `PLAYWRIGHT_CHROMIUM_EXECUTABLE` if necessary. The temporary web/API processes are stopped afterward.
- `pnpm --filter @immortalz/api db:check`: migration-history consistency.
- `pnpm smoke:auth`: custom auth/account UI and actual Next.js cookie gateway checks against a loopback-only upstream fixture on ports 3200/3201. Includes code entry, recovery, mobile layout, origin/body/endpoint restrictions, token isolation, cookie flags and logout. This does not establish live Turnkey delivery, passkey enrollment or wallet creation.
- `pnpm --filter @immortalz/api test:e2e --runInBand`: HTTP scaffold check with a database override. This does not prove a real PostgreSQL connection.

The GitHub Actions workflow runs the checks against PostgreSQL 17, applies migrations, repeats seeding, and runs the real server suite. Hosted CI execution is separate from local verification evidence.

## Build and runtime

`pnpm build` creates `apps/api/dist/` and `apps/web/.next/`. The API build preserves `src/` and `lib/` under `dist/`, packages SQL/Drizzle metadata, and runs with `pnpm --filter @immortalz/api start:prod`. Apply compiled migrations separately using `pnpm --filter @immortalz/api db:migrate:prod`; startup never pushes or migrates the schema.

Run jobs with `pnpm --filter @immortalz/api worker` locally or `worker:prod` for the compiled process. The Phase 3 worker supplies `system.noop`; email, broadcast, and on-chain handlers are registered by their later owning features. Jobs use leases, bounded retries and unique effect keys. Handlers must reconcile provider timeouts and use provider deduplication; a database lease alone does not guarantee exactly-once external delivery.

Production requires `NODE_ENV=production`, an HTTPS `WEB_ORIGIN`, private `STORAGE_DRIVER=s3`, `STORAGE_BUCKET`, `STORAGE_REGION`, optional HTTPS `STORAGE_ENDPOINT`, a certificate-verified PostgreSQL URL, and appropriate server IAM permissions. The bucket must block public ACLs/policies and report a non-public bucket policy; startup checks that configuration. Runtime principals and storage grants come from server identity adapters, not client headers.

Use `sslmode=verify-full` in production `DATABASE_URL`; insecure database TLS configuration is rejected. S3 startup needs permission to read the bucket public-access block and policy status, in addition to object read/write/delete. Live S3/IAM verification is a deployment gate; local integration checks exercise the filesystem adapter and unit checks exercise the S3 privacy prerequisite.

Liveness is `/api/v1/health/live`; readiness checks PostgreSQL. API errors include a request ID and UTC timestamp without database/provider details. Logs exclude headers, request bodies, query strings, and provider payloads. Never log raw credentials in feature handlers.

## Delivery boundaries

Phase 3 establishes responsive layouts, API validation/configuration, private storage, audit/idempotency/jobs, and repeatable tooling. Phase 4 implements custom email-code/passkey/recovery screens, server-verified identities, revocable sessions, account profile/wallet states, and Solana wallet provisioning/reconciliation. Its real-provider gate remains open until Turnkey credentials and a live rehearsal are available. Test fixtures are isolated from runtime; no production authentication bypass or mock privileged user is present. Scoped staff permissions, tournaments, live broadcast, and achievements remain in their planned phases.

The former API nested Git metadata and tooling were preserved locally in `.local/repository-backups/` when the workspace was consolidated. Application code now belongs to the root repository. The build board remains local and excluded through `.git/info/exclude`; it is not a CI input or published asset.

Product scope: `PRD.md`. Operations: `docs/TOURNAMENT_OPERATIONS.md`. Database/lifecycles: `docs/DATABASE_DESIGN.md`. Custom authentication: `docs/AUTHENTICATION.md`.
