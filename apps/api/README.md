# Hiosis API

The Hiosis backend (`@immortalz/api`) uses NestJS, Drizzle ORM and PostgreSQL. The Next.js frontend lives in `../web/`, and the Solana fixture market program in `../../programs/fixture-market/`. The repository [README](../../README.md) covers the whole stack and the demo.

## Database setup

The database source is [`lib/db/schema.ts`](lib/db/schema.ts), SQL migrations and Drizzle metadata live in [`lib/db/migrations/`](lib/db/migrations/), and the migration runner is [`lib/db/migrate.ts`](lib/db/migrate.ts).

From this `api` directory:

1. Install dependencies with `pnpm install --frozen-lockfile`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL`. Keep `.env` untracked. The example credentials are for local development only.
3. Start a local database with `docker compose up -d postgres`, or provide an existing local PostgreSQL server. Docker is optional; it is not installed by this project.
4. Apply reviewed migrations with `pnpm db:migrate`.
5. Optionally run `pnpm db:seed` to insert local title metadata. The seed refuses production and non-loopback hosts.
6. Run `pnpm start:dev`; the API defaults to port 3001. Startup requires a reachable database.

After changing the schema, run `pnpm db:generate`, inspect the SQL and snapshot, then `pnpm db:check` and `pnpm db:migrate`. Keep migration SQL and metadata in Git. Never use automatic schema push or startup migrations in production. Configure certificate-verified TLS with the production PostgreSQL URL and deploy with a restricted runtime database role.

For a compiled deployment, run `pnpm build` and `pnpm db:migrate:prod`. The build copies SQL and metadata into `dist/lib/db/migrations/`; the compiled runner resolves that adjacent directory independently of the shell's working directory. Keep the migration assets with the deployed build.

Application modules stay in `src/`; the database library lives directly in `lib/db/` at the API root. Both trees compile into `dist/`, with the API entry point at `dist/src/main.js`. Run the compiled API with `pnpm start:prod`.

Checks: `pnpm typecheck`, `pnpm lint:check`, `pnpm test --runInBand`, `pnpm test:e2e --runInBand`, `pnpm test:db`, and `pnpm build`. `test:db` applies the actual migrations on a fresh PGlite PostgreSQL engine without Docker; it does not prove multi-connection server behaviour, deployment, backup restoration, or a completed tournament workflow. The scaffold HTTP test overrides the database provider; it does not claim a live database connection.

The pool/config/lifecycle module is in `lib/db/`. Import `DatabaseModule` in a feature module and inject `DatabaseService` to use `database.db`. Business rules and authorisation stay in NestJS. Turnkey, Resend, LiveKit and Solana market integrations live in their own `src/` modules and are disabled until their environment variables are set (see `.env.example`). The development build policy permits esbuild's required binary setup and disables the optional Parcel watcher build.


NestJS reference: https://docs.nestjs.com/
