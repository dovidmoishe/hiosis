# Reviews and spectator delivery

The match operations page links to `/reviews` and `/broadcast`. Public discovery is `/tournaments`; canonical watch pages are `/matches/:matchId`, with `/broadcast/watch/:matchId` retained as an alias. See PUBLIC_COMPETITIONS.md for public context and verified-final consumers; verified producers are implemented and actual P16 provider acceptance remains open. Gameplay and observation still happen in external staff tools. No game integration, user screenshot dependency or automatic scoring is introduced.

## Review desk

Team managers can appeal a participating team's current verified result until `verifiedAt + appealMinutes` from its frozen rule version (30 minutes by default). Assigned, recently passkey-verified dispute reviewers can open a reasoned staff review outside that window. Players cannot draft scores or claim/rule on cases. Reviewers and auditors must hold the exact current match assignment and pass existing title/organisation and team-conflict checks; platform management alone grants no score/review authority.

Only one review can hold a competition at a time. Claiming a case snapshots the impact, pauses its source stage, marks the source disputed and places unstarted dependent matches under review. Scheduling and starting paused stages are denied. Already played dependent matches keep their participants, times and state. Impact previews include result revisions, downstream matches, linked standings, progression and awards. SHA-256 fingerprints and case/match/stage versions reject stale decisions; these fingerprints are concurrency checks, not on-chain records.

The assigned reviewer can uphold the existing result, escalate, or require a correction with a reason. Uphold restores only unchanged holds and never overwrites an intervening match/stage change. Escalation retains the hold. Rulings, case actions and affected-team/staff notification records are persisted. The private inbox and channel retry processor are implemented; actual email/provider acceptance remains open.

Assigned auditors can write a new correction draft with one score per recorded participant, a written observation and a reason. Drafts preserve the current verified revision. They can also reject an unpublished correction draft with a reason; this retains its history. Review-only draft editors do not publish official results.

**Correction publication:** Assigned independent reviewers can apply auditor correction revisions using a fresh impact fingerprint and an explicit downstream replay decision. Source history remains, obsolete supplemental tiebreaks are voided, played dependants receive fresh replay IDs, standings/progression rebuild and overturned awards are revoked atomically. See MVP_WORKFLOWS.md. Historical-fixture consumer tests remain useful; the added native P13/P14 and `smoke:mvp` journeys exercise actual producers. Real identity/observation/provider acceptance remains open.

## Replace an unstarted draw

In `/operations`, use **Preview replacement** on the active published draw. The same accepted entries and published format/draw policy apply. The preview records the source draw, affected matches/teams/staff and a fingerprint. Publication rechecks eligibility, locked rosters and the source impact. Changed matches invalidate the preview; live feeds, result evidence, active disputes, played or reviewed matches deny replacement.

Publication creates a separate replacement stage/draw and new stable match IDs. It cancels old matches and supersedes their draw while preserving their IDs, schedules, staff/lineup and draw history. Old public match URLs remain cancelled. Staff must schedule and assign the new matches explicitly; no private room or live feed is silently moved. Replacement is transactional, audited and notifies affected teams. After play begins, use a review/ruling rather than a redraw.

## Broadcast setup

Configure `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` only in the NestJS environment. Leave them blank to disable production transport. `LIVEKIT_BROADCAST_DELAY_SECONDS=0` is the accepted launch baseline. Nonzero values fail closed because this capture pipeline does not implement enforced delay. No recording or egress job is created. Private result audit media has its separate retention/hold policy.

Use a dedicated development LiveKit project and configure its signed webhook endpoint as `https://<api-host>/api/v1/broadcast/webhook`. This endpoint needs the raw `application/webhook+json` body; its SDK signature and body hash are checked independently of application login. No Next proxy route forwards provider webhooks. Provider events are deduplicated by event ID, stale events are recorded without applying them, and terminal sessions cannot be revived. Verify the deployment proxy preserves the exact body and Authorization header. Restrict webhook access and secrets at the deployment layer as appropriate.

Run the normal API **and durable worker** (`pnpm --filter @immortalz/api worker` in development, `worker:prod` for compiled deployment). Reconciliation checks publisher authority and heartbeats every 30 seconds. Browser heartbeats run every 15 seconds; 60 seconds without one expires the feed. Shutdown jobs take queue priority, retry provider failures and perform a second room sweep after the last possible 30-second join token. Failed/exhausted jobs must be handled operationally. The worker is required for provider shutdown even if the broadcaster's browser disappears.

Only assigned broadcasters with current sessions/recent trusted passkey verification receive short-lived, room-scoped screen-share/screen-audio publishing tokens. Viewer tokens have subscribe-only grants, hidden random viewer identities and no data publishing. Tokens are response-only, never stored in application records or logs. Playback token minting is rate limited (600/minute per server-observed IP; a shared BFF/proxy IP shares that budget). Review proxy scaling before increasing the agreed operating target.

Each stream session uses a unique provider room beneath a stable application match. Two active production slots are enforced transactionally. Each provider room requests a ceiling of 101 participants (one broadcaster plus 100 viewers); actual Cloud plan limits, region, bandwidth and cost remain unverified. Replacement requires ending/retiring the previous session. No stream transition changes match or result state.

Public status and token issuance recheck current publisher authority and heartbeat freshness. The viewer polls status and disconnects when the session changes, authority expires or the feed is taken down. The worker separately revokes/disconnects the publisher and deletes the provider room. Existing transport credentials require real provider revocation testing: application denial alone does not prove immediate provider disconnection. The delayed sweep handles an already issued join token recreating a room during its short lifetime. These are operating bounds dependent on a functioning worker/provider, not an availability guarantee.

## Staff rehearsal

1. Use desktop Chrome/Edge on HTTPS or localhost. Assign a broadcaster through governance, sign in and verify the staff passkey.
2. Choose the match, optionally request shared-window audio, and choose the actual approved game window/tab. Whole-monitor selections reported by the browser are rejected. Browsers cannot prove the semantic content of a window: hide private notifications, room codes, chats and unrelated applications yourself.
3. Check the local preview and whether shared audio is available. Approve it, then **Go live**. The server must observe a screen-share track before accepting live status. If tracks need time to arrive, use **Confirm live**.
4. Open public playback in an independent browser/device. It starts muted; unmute through the video controls. Viewers never request screen, microphone or camera access.
5. Exercise stopped capture, lost connection/reconnection, renewed staff verification, expired/revoked authority, emergency manager takedown and a replacement feed. Confirm the same match URL and unchanged official scores. A cancelled tournament/title/organisation must also remove availability.
6. Test two independent matches and 100 viewers each against the approved LiveKit Cloud quota, verify audio and capture on the actual staff tools, measure latency/quality and approve cost. Confirm worker outage/retry recovery and webhook authentication behind the actual proxy.

Local verification uses real NestJS/PostgreSQL, SDK-signed publisher/viewer tokens and signed raw webhooks. Only LiveKit room-control network calls are substituted in native tests. The browser rehearsal exercises real Next/Nest/database review decisions, capture-preview/stop cleanup through a synthetic local MediaStream, missing-configuration denial and anonymous offline viewing. Neither fixture proves actual game capture/audio, live WebRTC delivery or Cloud capacity. P16's delivery gate stays open until the real rehearsal passes.
