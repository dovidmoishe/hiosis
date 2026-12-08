# Project instructions

## Commits and branches

- Always use Conventional Commits: `type(scope): description`.
- Types: `feat`, `fix`, `refactor`, `perf`, `style`, `docs`, `test`, `build`, `ci`, `chore`.
- Use a meaningful scope: `web` for frontend, `api` for backend, and `repo`, `deps`, or `ci` for shared tooling.
- Write concise, lowercase, imperative descriptions of the actual change, with no trailing period. Use `style` only for formatting. Keep commits focused on one logical change.
- Never use `codex` in branch names. Use a meaningful lowercase prefix, such as `fix/`, `feat/`, `refactor/`, or `chore/`, followed by a concise description.

## Technology stack

- Keep the applications in the root pnpm workspace at `apps/api/` and `apps/web/`. The database library stays beside backend `src/`, at `apps/api/lib/db/`.
- Use Next.js for the frontend and NestJS for the application backend.
- Use Drizzle ORM with PostgreSQL for application persistence and versioned database migrations.
- Keep the backend schema at `apps/api/lib/db/schema.ts`, database helpers including `migrate.ts` beside it, CLI configuration at `apps/api/drizzle.config.ts`, and generated SQL/metadata in `apps/api/lib/db/migrations/`. Resolve migrations relative to the database module and include them in compiled builds. Use reviewed migrations rather than runtime schema push.
- Keep business rules, resource authorisation, and application database access in the NestJS backend. Next.js provides the player, organiser, admin, and public viewer interfaces.
- Use Turnkey for signup, authentication, and embedded wallet management; Immortalz maintains its own application identities and scoped permissions.
- Use Solana for blockchain/achievement work, Devnet in development, and preserve case-sensitive addresses/signatures. Do not introduce EVM-only wallet assumptions. Production issuer/RPC/program configuration belongs to the achievement phase.

## Product boundary

- Build an independent tournament platform: create tournaments, pair accepted teams, schedule matches, assign staff, stream their approved screen feeds, and record staff-audited results.
- Game/title records are configurable metadata. Do not introduce a mandatory named-game dependency, game API/SDK, game-account linking, automatic room creation, imported rank/statistics, or automatic game-result retrieval. Gameplay and observation happen through staff's external tools. For opt-in connected knockout fixtures, accept authenticated game-host finish events, publish a decisive result automatically, and keep the market closed through draw replays.
- Turnkey authentication/wallets, Immortalz's own application APIs, and the broadcast delivery service remain in scope. Keep stream state separate from match and verified-result state.

## Build board — applies to all project work

- Read `PRD.md` and `build-board/BUILD_BOARD.md` before implementation. The PRD defines scope; the local board tracks delivery across exactly 20 baseline phases.
- Treat the Markdown board as the source of truth. Preserve task IDs, dependencies, PRD references, history, and existing work. Never edit generated `build-board/index.html` directly.
- Use `[ ]` for planned, `[/]` for in progress, `[!]` for blocked, and `[x]` for done. Record a blocker's reason and next action in its indented `Blocker:` line.
- After every delivered feature, fix, or meaningful implementation increment, update the affected tasks before the final response. Partial work stays in progress; create a smaller task if necessary rather than overstating completion.
- Mark a task done only after implementing its behaviour and running appropriate verification. Add an indented `Evidence:` line with concrete paths, commands/results, or a deployment reference; distinguish local verification from production deployment. Scaffolding, mock data, or a successful build alone do not establish a complete product workflow.
- Update the board's `Updated:` date and append a dated entry under `## Delivery log` for each delivered increment, referencing task IDs, what changed, and verification. Record regressions by reopening tasks and logging why. Add phase-level `Gate evidence:` before completing a phase; its tasks, dependencies, and exit gate must all be satisfied.
- Run `node build-board/sync.mjs` after changing the board, then `node build-board/sync.mjs --check`. Keep the Markdown and HTML consistent. No server or application dependencies are needed to open the HTML file.
- Run the same sync/check commands after PRD changes. Keep every PRD section and acceptance criterion assigned to a phase; preserve exactly 20 baseline phases. Add newly discovered baseline work to the relevant phase with a new stable task ID.
- Keep post-baseline enhancements under `## Improvement backlog`; do not silently expand the agreed baseline or claim the PRD complete while baseline tasks remain.
- Keep the entire `/build-board/` directory local and untracked through `.git/info/exclude`. Never force-add it or publish its contents. Track `AGENTS.md`, `PRD.md`, and application changes normally unless instructed otherwise.
- If the local board is missing in another checkout, report that fact and reconstruct it from the PRD only when appropriate; do not fabricate prior completion or overwrite a recovered copy.
- In final handoffs, briefly report delivered task IDs, verification, remaining blockers, and board updates. Continue within the user's authorised task; the board itself does not authorise unrelated work or deployment.
