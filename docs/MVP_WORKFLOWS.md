# Local MVP workflows and deferred acceptance

Hiosis runs tournaments independently of games. Titles are metadata; staff arrange and observe actual gameplay in external tools. No result comes from a game API, a player's screenshot or the end of a broadcast.

## Staff result desk

Open `/results` and select a published match. Its assigned auditor records a placement for every actual participant, optional observed scores, a written observation and a reason. Save the draft, then submit it. Drafts and submitted results stay private. An independently assigned verifier reviews the evidence and verifies or returns the result. A returned result puts the match under review; the host can arrange a reviewed replay or cancellation through `/operations`.

Both actions require current session/passkey proof, exact match assignments, available title/organisation authority and no current/historical roster conflict. Platform management and broadcasting permission do not confer score authority. Verification is transactional, versioned and duplicate-safe; simultaneous/stale requests cannot publish a second result or advance another team. Written observations are the accepted launch audit basis; supporting media is optional and remains private.

Head-to-head records require one winning placement, with a loss, forfeit or disqualification for the other participant. Placement heats require a unique complete placement order. Points derive from the published rules, never from a submitted points field. Decimal scores use six-place integer arithmetic. Placement points have six decimal places and a bounded maximum so aggregate standings fit database precision.

A reviewed no-show requires an audited host no-show/forfeit action and a forfeited participant. It can decide advancement without inventing played-match counts or wins. An unplayed bye/walkover needs an auditor and independent verifier too. It can resolve a permitted draw slot, but cannot manufacture played-match activity, wins or eligibility points.

## Progression and finals

Each published round/heat defines a series containing its configured number of matches. All games in the series need verified results before qualification. Head-to-head series count wins; placement series total published placement points. A tied aggregate creates an additional match containing the tied teams. Staff must schedule, assign, observe and independently verify that match. No ID, random selection or hidden score decides a tie.

Verified series populate future match participants and locked-roster lineups once. Future games keep their original IDs and empty qualifier slots until then. Extra tie-breaks have separate IDs. Public schedules discover them normally. Standings snapshots retain all verified source revisions. Parallel eliminations with the same round/placement share a final placement rather than using an identifier as a sporting tie-break.

Cancelling a required game without a replacement keeps the tournament unresolved; it cannot turn earlier qualifiers into champions. After actual play, only platform management may cancel the whole event, after resolving active reviews and stopping active broadcasts. Verified scores and played-match history remain.

When every required series is settled, the tournament and its stages complete and its final table is preserved. A linked official season archives when its remaining competitions are settled. `/seasons/:id` displays only published official competitions for that season/title, keeping their tables separate. A new season starts without a table; unpublished season metadata stays private to platform managers. Community/publisher results cannot enter an official season table.

## Appeals and corrections

Use `/reviews` for a participating team's timely appeal or an assigned staff review. Claiming a review holds the source stage and unstarted dependants. The assigned reviewer also needs an independent verifier assignment to publish a correction drafted by an auditor. Refresh the impact preview after any draft/edit. Its fingerprint and case/source/stage versions must still match.

An explicit correction ruling cancels affected downstream matches and creates new replay IDs without overwriting their old participants, actual times, results or URLs. Replacement games need fresh scheduling, assignments and observations. Obsolete supplemental tie-breaks are voided; the rebuilt series creates new tie-breaks only if still required. Correcting any series game or its supplemental tie-break recalculates the canonical qualification basis. Each effect records the source revision set, with prior effects superseded rather than silently changed.

Stop affected broadcasts before applying a correction. Overlapping reviews must be resolved. Publication atomically replaces the source revision, supersedes affected outcomes/standings, rebuilds participants/progression, revokes awards based on the overturned final and records reasons and notifications. An upstream correction never silently rewrites already-played downstream gameplay.

## Admissions

Applications remain separate from accepted entries. Waiting offers reserve capacity, follow FIFO among teams without a pending offer, expire at the configured deadline/participant lock and can be accepted only by the appropriate team manager. Multiple reserved places can be offered and accepted safely. Withdrawal/rejection cannot repeat its effects.

The worker closes elapsed application windows while leaving timely applications available for review. Platform/organiser management can audit a deadline extension and reopen registration before locks. Platform managers have a collapsed late-application form in `/competitions`: it searches active teams, loads their current roster and records a reason. Late application does not bypass eligibility, capacity, moderation or the published draw lock. Ordinary post-lock withdrawals go to assigned staff for a reviewed forfeit/withdrawal decision, not a new entry or silent redraw.

## Notifications and active registry

`/notifications` is the authenticated inbox, with read status, channel/type preferences and email delivery/retry state. Essential competition notices remain visible and cannot be disabled by optional preferences. Relevant title profiles receive publication/registration notices; roster members, owners and assigned staff receive their applicable operational updates. Progression effects have deduplicated qualification/elimination notices. An email contains a generic update and inbox link, never room details, score drafts, audit notes or publishing secrets.

The worker reconciles notification records into deliveries. Email uses [Resend's send endpoint](https://resend.com/docs/api-reference/emails/send-email) and [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys). Configure server-only `RESEND_API_KEY` and `NOTIFICATION_FROM`. Missing configuration preserves the inbox and marks delivery visibly; never-attempted records resume when configuration becomes available. Transport failures use bounded backoff and at most six attempts. Attempts outside the safe provider deduplication window require operator review instead of an ambiguous automatic resend. A failed email cannot change a result or admission decision.

Registration deadlines have a 24-hour reminder, waiting offers a one-hour reminder and upcoming matches a one-hour reminder. Timestamp-based keys prevent duplicate reminders while allowing a changed deadline/schedule to produce a new notice.

Title managers configure inactivity under `/admin/games`. Defaults are 60 days without recorded participation/roster response, followed by a 14-day owner warning. Accepted/live competition entries protect the slot. A response or resumed activity restores the warning case; expiry releases the registry allocation and marks the team inactive. It never deletes the team, membership history, locked rosters, placements or achievements. Owners reactivate through team controls, subject to current title availability, roster limits and active-slot capacity. Tournament eligibility still applies separately.

Team profiles include historical final tables, locked competition rosters and attributable awards through inactivity and renaming. Disabled/anonymised profile labels do not disclose an old roster name. Player game dashboards retain their own title-scoped history. Inactivity never creates verified activity or mixes title/competition categories.

Private audit files expire 30 days after competition closure, or after 30 days for unattached uploads. Open/held/escalated disputes preserve attached files. The worker queues registry and media maintenance with durable failure/retry visibility. Only eligible UUID storage objects are deleted, with deletion metadata/audit retained. Written observations and competitive history remain records; this policy does not erase verified results.

## Attributable awards

The award desk supports teams and actual verified player participants. `/records` separates platform approval of a tournament issuer from scoped award issuance. The issuer/category and permitted types come from published rules. Only a current verified final, valid source revisions and resolved reviews can support an award. A championship title requires the verified winner and the correct official/community/publisher category. Player awards require actual verified lineup participation. Duplicate issuance returns the same record.

Published award choices are placement, participation, qualification and champion. Champion maps to official_championship, community_win or publisher_win according to the frozen category, so an organiser cannot choose another origin. Qualification records reference an actual unsuperseded verified advancement event, including a team that later lost a subsequent round.

Awards preserve a stable recipient, issuer, category, competition/title, final snapshot, placement and SHA-256 reference. Corrections revoke old awards while preserving their identity and reason. No award operation signs with a player's wallet. This increment creates off-chain verified records; Solana issuer/program/RPC/signing and on-chain publication/retry/revocation acceptance remain explicitly deferred. No transaction or on-chain permanence is claimed by the local award UI.

## Verification boundaries

Run `pnpm verify`, `pnpm test:server`, `pnpm smoke:mvp`, and the existing auth/catalogue/team/competition/operations/review/public rehearsals against disposable loopback databases. The new browser rehearsal uses real production Next/Nest/PostgreSQL application paths for admissions, draws, actual match lifecycle, auditor/verifier UI, public finals, season table, issuer approval, award, inbox and team history. Only initial identity/scoped-role state and clock passage are fixtures. Result, progression, final and award rows are produced by the application. Automated axe checks and loaded responsive checks complement, but do not replace, real assistive-technology/device testing.

`pnpm smoke:backup` uses actual `pg_dump`/`pg_restore`, authenticated encryption/tamper rejection and a fresh isolated restore to check stable IDs, audit, migrations/constraints, notification deduplication and pending jobs. Set matching `PG_DUMP_PATH`/`PG_RESTORE_PATH` or install them on PATH; the slim embedded server may omit these utilities. `BACKUP_TEST_DATABASE_URL` can select a separate loopback test cluster. A dump utility must support the server major version. The rehearsal key stays in memory and its fixture archive is not a production backup. Do not point this rehearsal at production.

Remaining external acceptance: real Turnkey login/recovery/wallets, external staff observation/audio/picker, LiveKit delivery/reconnect/takedown and two matches with 100 viewers each, Resend receipt, production private storage/IAM, Solana publication, daily encrypted remote backups/key recovery, restore/availability targets and authorised deployment. See `LAUNCH_RUNBOOK.md`. Credentials alone do not constitute a passed rehearsal.
