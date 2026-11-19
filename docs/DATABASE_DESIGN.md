# Entity, schema, and lifecycle design

Updated: 2026-11-17
Scope: Phase 2 entity design plus Phase 4 authentication persistence in PRD.md v5.5, with the accepted tournament policies in TOURNAMENT_OPERATIONS.md.

The executable source is `apps/api/lib/db/schema.ts`. Drizzle Kit generates versioned PostgreSQL SQL and metadata in `apps/api/lib/db/migrations/`. SQL tables and constraints are implemented here; business APIs, authorisation guards, admission transactions, format engines, dashboards, and provider integrations are implemented in later phases. This distinction is part of the delivery gate.

## 1. Entity ownership and relationships

All business IDs are UUIDs. References use IDs, never names. Times use PostgreSQL `timestamptz` and are rendered in the viewer's timezone. Numeric scores/points use decimal columns to avoid floating-point standings drift; API boundaries must serialize them consistently as decimal strings.

### Identity and authority — P02-01; PRD 4–6, 10, 20

- `users`: stable Immortalz identity and profile/readiness metadata, with disable/anonymisation state.
- `auth_identities`: a user's Turnkey organisation/user references; the provider pair is unique. Explicit credential linking attaches to the existing user. No raw auth tokens are persisted.
- Phase 4 adds `auth_sessions` (hashed opaque token and unique provider-session hash, expiry/revocation), `auth_challenges` (email/key-bound OTP attempt, expiry, consumed state and verification hash), `auth_session_challenges` (one-use key-possession nonces), `auth_rate_limits` (durable hashed fixed-window buckets), and `auth_provisioning` (independently committed remote-creation marker and confirmed organisation reference). The schema now has 66 tables. Detailed flows and live-provider limits are in AUTHENTICATION.md.
- `wallets`: the intended embedded-wallet provisioning operation, purpose, retry key, provider reference, and recoverable state. One wallet per user/purpose; failed provisioning preserves the application identity.
- `wallet_accounts`: chain namespace/reference, address, and derivation reference. No private keys or seed phrases.
- `games`: configurable title labels, roster defaults, active-team capacity, and format/policy metadata. No API credentials, adapter configuration, external game IDs, or game-stat import entities.
- `player_game_profiles`: one manual profile per user/title with optional staff confirmation provenance.
- `organisations`, `organisation_members`, `organisation_games`: approved organiser identity, historical membership, and revocable title permissions.
- `permission_grants`: one explicit platform/team/tournament/organisation scope per capability grant. Membership/ownership alone must not imply all administrative capabilities. Revocation preserves grant history.
- `suspensions`: exactly one player/team subject and either global, title, or tournament scope; no automatic cross-title suspension unless its scope explicitly says so.

### Teams and readiness — P02-02; PRD 7–9

- `teams`: permanent identity, title, owner, normalised unique name, and registry state. Inactivity changes state; it does not delete identity.
- `team_members`: dated membership periods. A partial unique index enforces one active membership per player/title; composite references enforce the team's title. Historical rows support prior rosters.
- `team_invitations`, `team_join_requests`, `ownership_transfers`: explicit requests, actors, decisions/expiry, and one outstanding operation per applicable subject. Invitation acceptance still needs roster-capacity and lock checks in the service.
- `registry_allocations`: historical active-slot allocations, independent from accepted tournament entries. Only unreleased allocations count toward the title's active registry capacity.
- `team_activity`, `inactivity_cases`: idempotent activity provenance and warning/protection/release/reactivation history with policy snapshots.
- `eligibility_policies`: immutable, versioned title or tournament requirements. `eligibility_evaluations` records a player/team checkpoint with measurable progress/reasons and the exact policy used.

### Competition and admission — P02-03; PRD 10–12

- `seasons`: dated official title context. Each new season retains its own identity; old standings are never reset in place.
- `tournaments`: owner/category/title, optional official season, capacity, admission/start dates, lifecycle, and optimistic version. Publisher events require an organisation; community/publisher events cannot belong to an official season.
- `rule_versions`: immutable revisions of tournament scoring, format, roster, eligibility reference, byes, tie-breakers, timing, independence, and appeal policies. `rules` contains the format-dependent details; dedicated columns cover relational scope and frequently checked roster values.
- `applications`: one team/tournament application with original server submission time, rule/evaluation references, review state, actor, reason, and explicit late-override reason.
- `entries`: a distinct accepted participant tied by composite foreign key to the same application/team/title/tournament. Unreleased entries consume capacity. Retain released entries and progression status for history.
- `waiting_list_entries`, `waiting_list_offers`: queue position/history and expiring invitations. Offers do not reserve accepted capacity; accepting an offer must still recheck capacity and use organiser approval. Released entries can be reinstated only before locks through an audited transaction; do not create duplicate application identities.
- `roster_snapshots`, `roster_players`: immutable entry roster revisions and recorded member/display-handle context. Membership links survive departure. A match points at the snapshot it actually used, not today's roster.

### Draws, matches, and broadcasts — P02-04; PRD 13–17

- `stages`, `heats`: ordered format/configuration and grouping within one tournament.
- `draw_revisions`, `draw_slots`: recorded manual/seeded/random input, publication/supersession, explicit match positions, accepted entries or future source-match placements, and explicit byes. A future qualifier is not an invented team. Duplicate assignment across multiple matches can be valid when a heat has several games; coverage/count rules belong to the format validator.
- `matches`: stable public identity, stage/optional heat, schedule, actual start/end, cancellation, match state, and stale-edit version. Its public route is `/matches/{id}`; another table is unnecessary for a URL derived from a stable ID.
- `match_participants`, `match_lineups`: resolved entry positions, attendance, roster revision, and actual selected players. Composite keys prohibit another tournament's entry or another roster's player from being attached.
- `match_staff`: revocable host/spectator/broadcast/audit/verify/dispute capabilities. Scoped grants and conflict checks are still required; assignment alone does not grant platform-wide authority.
- `match_operations`, `schedule_changes`: versioned private operational instructions/encrypted room notes and explicit schedule history.
- `stream_sessions`: replaceable provider sessions with publishing-secret references, public playback identifier, stream state, reconnect/heartbeat metadata, delay, and optional recording retention. One current ready/live/interrupted session per match. Secrets stay in a secret manager or encrypted store; never return publisher references to anonymous viewers.

### Results, history, and achievements — P02-05; PRD 18–20

- `result_revisions`, `result_scores`: staff observation basis, immutable verified revision, verifier/time, rule version, participant metrics/score/placement/outcome. A partial unique index permits only one current verified revision per match; superseded revisions remain available.
- `media_objects`, `audit_materials`: private storage metadata and optional staff notes/media/references tied to a result revision. Expiring a binary preserves its provenance record. Player uploads are not an official-score channel.
- `disputes`, `dispute_rulings`: assigned independent review, reason, deadline, successive rulings, and explicit downstream impact. A correction creates a new result revision; it never edits the previous verified payload.
- `progression_events`: source result, recipient entry, optional destination stage, qualified/eliminated/disqualified/withdrawn state, and unique effect key. Superseded advancement remains explainable.
- `standing_snapshots`, `standing_sources`, `standing_rows`: published/final standings with exact rule/result inputs, recipient entries, decimals, nullable format-specific win/loss fields, and tiebreak values. Official season reads include only its official tournaments. If multiple official tournaments contribute to one season, their aggregation must be published in the rules; never sum unrelated events implicitly.
- `achievement_issuers`, `achievements`: tournament/category-scoped issuer approval, permitted types, user/team recipient, stable award key, final standings basis, and correction/revocation reason. Category composite keys and an explicit championship check prevent community awards impersonating an official championship.
- `publication_attempts`: chain/reference/hash, operation, stable publication key and numbered attempts, provider/transaction reference, retry state, and failures. A new attempt is not permission to submit another transaction when the prior outcome is uncertain. Batch-chain publication is not assumed.

### Delivery and audit support — P02-06; PRD 21–24

- `notifications`, `notification_preferences`, `notification_deliveries`: user-scoped inbox, channel/type preferences, recipient deduplication, provider delivery state and retry counters. Essential notice rules still apply even when an optional channel is disabled.
- `audit_events`: actor/system identity, resource and optional tournament, request correlation, reason, and redacted before/after data. Resource IDs are deliberately polymorphic audit references; they are not a general-purpose permission relationship.
- `background_jobs`: durable outbox/job records with unique effect keys, run time, bounded attempts, worker lease, and visible failed state. One worker claims each due job transactionally.
- `idempotency_keys`: actor/operation/key, request hash, processing/completed/failed status, expiry, and a safe response. A reused key with a different hash is rejected, not replayed.
- `retention_policies`: dated revisions for privacy, evidence, recording, and audit lifecycle. A legal/dispute hold is represented in policy metadata and prevents the retention worker deleting covered media.

## 2. Lifecycle contracts — P02-07

The enums constrain stored values. NestJS transaction services must enforce the transitions and prerequisites below; a valid enum value alone does not authorise a transition.

- Tournament: draft → published → registration_open → registration_closed → participants_locked → scheduled → in_progress → completed → archived. Explicit cancellation is available before normal closure with a reason and affected-team notices. Publishing requires complete versioned rules; opening/closing also checks server time. Participant lock requires resolved applications/offers and readiness; start requires a reviewed draw, resolved schedules, and assigned staff. Completion requires verified finals and resolved blocking disputes. Date changes/reopening require an authorised audited action; do not silently reverse states.
- Application: submitted → under_review → accepted/rejected/waitlisted, or withdrawn. A waiting team may be accepted through a valid offer and authorised capacity transaction. Revoking acceptance records an entry release and reason; it does not erase the original decision. Reapplication updates the existing application with audit history; submission time cannot be rewritten to make a late application timely.
- Team: active → at_risk → inactive, or suspended by staff. A warning resolution can restore active; reactivation allocates a slot only after a locked capacity check. Protected ongoing entries prevent automated release. Membership departure ends a row; a later join starts a new period.
- Draw: draft → published → locked; replacement creates a new revision and supersedes the old one. Publishing the first draw locks the roster policy. No redraw may overwrite live/completed match facts.
- Match: scheduled → awaiting_attendance → in_progress → awaiting_results → completed. Missing/conflicting observation routes to under_review; a dispute routes to disputed and pauses affected progression. Review may return to the appropriate prior operational state, create a replay/reschedule, or cancel with a ruling. Completed requires a verified current result. Schedule/start/end updates do not originate from broadcast webhooks.
- Result: draft → submitted → verified or rejected. A verified revision becomes superseded only in an atomic reviewed correction that replaces it and handles downstream effects. Verified/superseded score payloads are immutable under the application write path. Enforce actor assignments and independent official verification before updating state.
- Stream: ready → live → interrupted → live, or ended/unavailable/cancelled. Reconnect can create a replacement session after ending the old active session. Match ID stays fixed. No stream state writes competitive outcomes.
- Dispute: open → under_review → resolved, escalated, or withdrawn. Preserve every ruling. A ruling can request a new result revision, replay, cancellation, or upheld outcome with downstream impact recorded.
- Job/publication: pending → running → succeeded/failed; retry returns failed to pending after reconciliation/backoff. Exhausted jobs remain visible. Cancelling an external action must account for already-sent provider requests.

## 3. Database enforcement versus service transactions

Implemented SQL enforcement: primary/foreign/composite keys; same-title team membership/registration and same-tournament draw/result/standings scope; unique current membership, request, published draw, active stream, verified result, recipient notification, and operation keys; positive roster/capacity/order values; admission time ordering; explicit single-subject/scope checks; verifier provenance; issuer category; and restricted deletion of referenced history.

Required service enforcement in subsequent phases: authenticated identity/permissions, organisation approval, publisher title approval, invitation expiry, owner membership, roster counts/locks/substitutions, eligibility evaluation subject/freshness and tournament policy relevance, accepted application state, draw completeness and scoring semantics, observer reliability, verifier independence, immutable published payloads, suspension scope, verified-only standings/awards, retention holds, and anonymous projection filtering. These require current state, actors, and multiple records; this schema does not pretend that foreign keys implement them.

### Capacity transaction protocol

1. Start a PostgreSQL transaction and claim/check the actor's idempotency key/request hash.
2. Lock the owning `games` row for registry allocation or `tournaments` row for admission with `SELECT ... FOR UPDATE`. Every code path that changes that capacity uses the same parent lock, including withdrawals, promotions, capacity edits, and reactivation.
3. Check server time, state/version, actor scope, roster snapshot, suspensions, current eligibility, and active count under the lock. Reject if the count is at capacity. Waiting-list offers have no reserved slots.
4. Insert/restore the allocation or entry; update the application/queue decision; write audit and durable notification/job records in the same transaction. Mark the idempotency response complete and commit.
5. Deliver email/broadcast/wallet effects asynchronously, never while holding the capacity lock. Conflicting retries load the prior response. Retry transient serialization/deadlock failures with a bounded policy.

This protocol prevents two approvals taking the final slot only when all write paths use it. The integration checks validate SQL constraints and rollback, not an unimplemented admission API or a multi-connection capacity race.

### Result, correction, and advancement transactions

Lock the match and the affected stage before reading current verified state. Enforce an optimistic `version` predicate for staff edits. Validate the participant set, exact rule version, required metrics/ranges, placements, observer basis, permissions, independent verifier, and lack of blocking disputes. Finalisation writes verifier provenance, match state, audit, and unique effect jobs atomically. Derived standings use only verified revisions; each job keys its input revision and operation.

Corrections first preview the impacted standings, qualification slots, schedules, and awards. Lock affected records in deterministic order; pause progression. Supersede the prior result and create the new verified revision in one transaction. Preserve prior standings/progression/award references; explicitly decide any started downstream match before resuming. If validation or any dependent write fails, roll back the entire correction.

### Worker, scheduling, and provider protocol

Claim jobs with a short `FOR UPDATE SKIP LOCKED` transaction and lease expiry, then release database locks before provider I/O. Use stable provider idempotency keys where supported. After timeout, reconcile by provider request/transaction reference before resubmitting. Exponential backoff has a ceiling and maximum attempts; failed jobs are visible for controlled retries.

Scheduling changes lock affected matches and the teams/staff resource rows in stable ID order, then query overlapping intervals with preparation buffers. Explicit authorised overrides need a reason. An index is not an overlap detector; add exclusion constraints only if the implemented scheduling representation warrants them. Attendance and observation failures are operational facts, not stream-derived outcomes.

## 4. Migrations, seeds, indexes, and verification

- Drizzle schema source stays at `lib/db/schema.ts` inside the NestJS API. Config is `drizzle.config.ts`; pool/lifecycle/config/migrate/seed helpers live alongside the schema in `lib/db/`.
- SQL migrations and the complete `meta/` journal/snapshots stay in `lib/db/migrations/`. The migration runner uses the adjacent directory rather than the working directory. `pnpm build` compiles both `src/` and the root `lib/`, then `lib/db/copy-migrations.mjs` copies migration assets into `dist/lib/db/migrations/`; `pnpm db:migrate:prod` runs the compiled migration script without requiring the development TypeScript runner. The API entry point compiles to `dist/src/main.js`; Nest development startup resolves that path and `start:prod` uses it explicitly.
- Generate SQL with `pnpm db:generate`, inspect the diff and generated snapshot, check migration history with `pnpm db:check`, and apply through `pnpm db:migrate` once per deployment. Do not run schema push or automatic migrations on API startup.
- Keep committed migration SQL and metadata together. Never edit an applied migration; create a forward migration. Use expand/backfill/contract for destructive changes; rehearse recovery on a restored copy first.
- The development seed now inserts a clearly marked local title, three unverified fixture players, one team, memberships, and a registry allocation. It creates no privileged users, login credentials, invented Turnkey identities, results, or chain records, refuses production/non-loopback URLs, and can be rerun without duplicating fixtures. Tournament and authentication journeys remain their later phases.
- Indexes target admission queues, active-slot counts, memberships, schedules, staff assignments, inboxes, eligibility checkpoints, audit-resource history, and due jobs. Composite FK uniqueness additionally protects scope. Add query-plan-driven indexes as real API access patterns become available; do not claim performance from an index inventory alone.
- PGlite tests run the actual generated PostgreSQL migrations on a fresh local PostgreSQL WASM engine, rerun them, and exercise foreign/unique/check constraints and transaction rollback. PGlite is a dev dependency, not the production database driver.
- NestJS uses `pg` pooling and Drizzle; startup checks database connectivity and shutdown closes the pool. Use certificate-verified TLS for production. The sample Compose service is local-only PostgreSQL 17 with a persistent named volume and health check.
- Phase 3 adds real native PostgreSQL connection/migration checks, concurrent idempotency and worker claims, private local media access, and a web/API/database browser smoke check. Multi-connection tournament admission, backup restoration, production TLS/roles, live provider recovery, and staff capture rehearsal remain later verification gates. A database owner can still bypass application-level immutability; deployment must use an appropriate runtime role and protect historical writes through audited services.

## 5. Phase 2 review and exit evidence

The 61-table schema covers every P02-01–P02-07 domain group and PRD 23 invariant. Review the SQL alongside this document: no linked game account, game API credential, imported rank, result scraping, or automatic game-room entity is present. Public-watch identity is the match ID; publishing and room credentials remain separate private records. Provider choices and numerical policy defaults can change without changing core entity identity.

Acceptance of the Phase 2 design does not complete any later tournament API or user workflow. The build board records actual commands/results and remaining operational decisions separately.

Primary implementation references: [Drizzle PostgreSQL](https://orm.drizzle.team/docs/get-started-postgresql), [constraints](https://orm.drizzle.team/docs/indexes-constraints), [migration generation](https://orm.drizzle.team/docs/drizzle-kit-generate), and [NestJS providers](https://docs.nestjs.com/fundamentals/custom-providers), checked 2026-11-16. Installed stable package versions and API types are pinned by the pnpm lockfile; no release-candidate migration format is assumed.
