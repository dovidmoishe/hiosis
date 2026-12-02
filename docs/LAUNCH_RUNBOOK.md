# Hiosis launch runbook

## Local/operator commands

Keep the API, web application and durable worker as separate supervised processes from the same reviewed release. Use the root pnpm workspace and reviewed `apps/api/lib/db/migrations/` assets. Never use a runtime schema push.

1. Install with `pnpm install --frozen-lockfile` and run `pnpm verify`.
2. Configure the API environment and a separate web server environment. `API_BASE_URL` is server-only; `WEB_ORIGIN` must match both services exactly. Keep the public URL stable across releases.
3. Back up the target database, apply `pnpm db:migrate`, and build with `pnpm build` if CI has not already produced the release artifacts. Verify compiled migration assets are packaged.
4. Start the API using `pnpm --filter @immortalz/api start:prod`, the compiled worker using `pnpm --filter @immortalz/api worker:prod`, and Next using `pnpm --filter @immortalz/web exec next start --port <web-port>`. Use deployment process-manager configuration with automatic restart and graceful shutdown.
5. Check `/api/v1/health/ready`, public discovery, protected anonymous denials and the worker's failed-job inventory. Check the actual public hostname, TLS/cookie/WebAuthn origin and viewer/player/organiser/admin routes.

For local PostgreSQL use `pnpm db:local`; `LOCAL_POSTGRES_PORT` selects another port when a different project occupies the default. Keep the matching loopback URL in ignored `apps/api/.env`. Never stop another project's listener or treat its database as Hiosis. The 2026-11-25 local work uses Hiosis on 55433.

## Credentials and external rehearsal

- **Turnkey:** configure the documented development organisation and restricted authentication API key, email OTP, RP/domain, user passkeys and wallet provisioning/reconciliation. Run actual signup, recovery and wallet association. Use the controlled bootstrap command for the initial administrator after real identity verification; there is no development login bypass. Test independent staff and the two-person privileged recovery policy.
- **LiveKit:** use a dedicated project, server-only keys and the signed raw webhook route. Run the durable worker. Assign host/auditor/broadcaster/verifier independently as required, select an approved game view in desktop Chrome/Edge and verify capture/audio on a separate viewer device. Rehearse interruptions, replacement feeds at the same URL, session/role revocation, takedown and both concurrent matches with 100 viewers each. Confirm project quota/cost and audio/picker behaviour. Stream completion must not publish a result.
- **Email:** configure a verified sender and Resend key. Inspect inbox and delivery state; verify actual receipt and a temporary failure/recovery without duplicate messages or sporting state changes. Use a controlled test recipient. Optional preferences must not hide essential operational inbox notices.
- **Storage/database:** production requires certificate-verified PostgreSQL TLS, private S3-compatible storage with public access blocked and suitable IAM. Rehearse upload/access/retention deletion and dispute holds with the actual deployment identity. Keep `MATCH_ROOM_KEY` in the secret manager; preserve it during rolling deployment and recovery so existing private room records remain readable.
- **Solana:** select and approve the production issuer/program or record representation, dedicated issuer signing authority, network/RPC and fee funding. Start with Devnet. Keep transaction references case-sensitive. Verify publication ambiguity, retry, issuer attribution and overturned-award references before enabling production publication. Off-chain award issuance remains usable while this is deferred.

## First competition rehearsal

Use at least one official season and separate community/publisher events on representative title labels. Use both supported formats, uneven fields, series and an audited tie-break. Complete real signup/team preparation, timed applications, capacity/waiting offers, roster locks, draw review, assignments, schedule/attendance, external observation, independent results, next-round participants, finals, history and approved awards.

Deliberately exercise a no-show, missing observation, disputed result, played downstream correction and rescheduling/replacement. Resolve each with the intended staff roles and explicit reasons; do not repair sporting rows by direct SQL. Check public pages never expose room credentials, drafts or audit media. Verify anonymous playback, read-only viewers and useful cancelled/offline/final URLs. Record operator/device/audio evidence and outstanding exceptions.

Assign at least an independent auditor and verifier for official results, an approved broadcaster, host/coordinator and a dispute reviewer with no team conflict. Confirm coverage and escalation contacts for every scheduled match. A single staff account cannot supply its own independent review.

## Backups, rollback and recovery

Schedule encrypted database backups at least daily to access-controlled remote storage. Production needs an approved destination, retention policy, secret-manager encryption key, access logging, monitoring and key recovery. Back up private storage and preserve encryption/signing references needed to read existing records. Confirm an actual restore into an isolated environment using the deployed PostgreSQL major version and reviewed release.

The target is restoration within four hours and at most 24 hours of data loss, with 99.5% monthly availability. Local restore scripts do not establish those production targets. Record backup age, restore duration and tests of outstanding jobs, idempotency and provider reconciliation. A database lease does not prove exactly-once external delivery; retain provider idempotency/signature evidence before retrying an ambiguous side effect.

For a failed release, stop new competition mutations, preserve logs and provider transaction/stream references, and roll back application artifacts only when compatible with the applied schema. Review data/migration changes before any database rollback. Restore to an isolated target first, validate source revisions and outstanding jobs, reconcile external effects, then authorise recovery cutover. Never delete historical results to make a migration or redraw succeed.

## Release evidence

Record the reviewed commit/artifacts, migration version, configured domains/services, actual rehearsals, accessibility/device and concurrency results, backup/restore evidence, operating staff and authorised deployment. Update the local board honestly. Provider credentials, passing builds and synthetic sessions do not by themselves make the platform operationally ready.

The CI backup rehearsal uses PostgreSQL 17 client tools from the same pinned container image as its disposable database service. Hosted CI has not been executed by the local rehearsal. See `ACCEPTANCE_STATUS.md` for the 35-criterion evidence checklist.
