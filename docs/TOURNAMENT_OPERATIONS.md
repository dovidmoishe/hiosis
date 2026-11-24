# Tournament operations baseline

Updated: 2026-11-16
Authority: PRD.md v5.3; user decisions in the product discussion.

This is the Phase 1 rulebook and match-day runbook. The user accepted the tournament/admission defaults and the numeric/privacy/operating defaults on 2026-11-16, and specified Solana as the chain. The service recommendations below are the planning baseline with that correction; implementation and release verification remain separate. No provider account, production quota, subscription, or deployment has been created by this document.

## 1. Agreed tournament and team policies

- Launch formats: single-elimination head-to-head and placement-based heats. A tournament can combine successive heat stages and a final. Additional formats require an explicit design and implementation task.
- Before publication, define title metadata, minimum/maximum roster, playing lineup, substitutes, capacity, scoring fields, matches per stage, advancement, byes, tie-breakers, eligibility, deadlines, and staff requirements. Missing rules prevent publication.
- Titles are metadata. Rooms, invitations, actual gameplay, and staff observation are arranged externally; Immortalz does not connect to games.
- Each player has at most one current team membership per title. Different titles can have independent memberships.
- Team names are unique within a title, including historical teams. Trim leading/trailing whitespace, collapse internal whitespace, and compare lowercase forms; stable IDs survive renaming.
- Team ownership transfers require the new owner's explicit acceptance. The recipient must be an active member; an owner cannot leave until transfer or an audited staff resolution completes.
- Roster snapshots lock when the draw is first published. A permitted emergency substitution creates a reviewed new snapshot before the affected match starts; it cannot rewrite a played lineup. No self-service changes bypass locks.

## 2. Agreed admission and authority policies

- Owners apply during the published window. Use server time and an inclusive opening/exclusive closing boundary: `opens_at <= now < closes_at`.
- Organisers manually review applications, including timely applications reviewed after the window closes. Eligibility does not grant admission automatically.
- Pending applications, waiting-list positions, and offers are not accepted entries. Approval/promotion must atomically recheck eligibility, roster, and available capacity.
- Waiting-list offers follow original queue order, skipping recorded ineligible/declined/expired positions. Queue changes need an audited reason. Offer expiry is configurable.
- No new entries after the draw locks. Before lock, an authorised late application requires an explicit reason and audit event. After play begins, withdrawals use the published forfeit/withdrawal rules.
- Verified accounts can create community events, subject to moderation. Here verified means an authenticated account with verified email and a completed profile; no real-world identity verification service is implied.
- Community and publisher results never alter official standings. Approved organisations may operate only their authorised titles/events.
- Broadcasting, score entry, verification, dispute resolution, and achievement issuance are distinct capabilities scoped to the applicable tournament/match.
- Official events require a second authorised person to verify results. Staff cannot audit, verify, or decide disputes for their own team. Community events may configure independent review, but conflicts of interest always require a replacement reviewer.
- Suspension decisions require scope, reason, dates, actor, notification, and a route to an independent appeal. No silent deletion of participation history.

## 3. Agreed configurable numeric and privacy defaults

Accepted as starting defaults on 2026-11-16; event-specific changes must be published and versioned:

- Waiting-list offer: 24 hours, shortened only by a published event deadline; offers must expire before participant lock.
- No-show grace: 10 minutes after the scheduled time and staff readiness. Record attendance attempts; assigned staff decide a forfeit under the rules. Never infer no-show from stream disconnection.
- Dispute window: 30 minutes after publication of a verified result. Staff may reopen a serious integrity issue with an audited reason. An appeal pauses affected advancement.
- Draws: reproducible recorded randomisation unless seeded/manual placement is published. Record seed, algorithm version, input entries, and any adjustments. For head-to-head ties or tied qualification cutoffs not resolved by published score metrics, schedule an additional audited tiebreak match; do not invent a winner.
- Inactivity: 60 days without qualifying platform activity, then a 14-day warning. Protect teams with accepted ongoing competition obligations. Roster churn alone must not indefinitely manufacture activity. Reactivation checks current registry capacity.
- Preserve team IDs, membership dates, final standings, and attributed achievements. Personal account data can be anonymised while retaining appropriate pseudonymous competitive references; do not hard-delete referenced users or historical teams.
- Private audit media: expire 30 days after event closure unless an open dispute requires a documented hold. No recordings/replays by default. Store media privately; evidence records can remain as metadata after the binary expires.
- Proposed operational audit-log retention: 365 days, with no credentials, private keys, or sensitive room data in audit JSON. This additional numeric detail is a recommendation, not part of the user's accepted 30-day media policy. Required competitive provenance is retained separately with its historical records. Privacy jurisdiction and retention exceptions need review before public launch.
- Ownership acceptance requires fresh authentication. Privileged recovery and suspension appeals require two authorised staff approvals and a reason. A support agent must never gain signing access to a player's wallet to restore application access.

## 4. Service planning baseline and agreed operating targets

The user corrected the chain to Solana. Retain the other recommended services as the planning baseline; live integration and validation belong to their delivery phases. Additional details not included in the accepted questions are labelled recommendations.

- Turnkey email OTP onboarding plus linked passkeys. Require passkeys/fresh authentication for privileged staff. Account recovery must use the provider's supported credential/linking flow, preserve the Immortalz user ID, and revoke affected application sessions. Recovery design must be exercised in Phase 4; do not replace it with a home-built password reset or support-held seed phrase.
- A Solana wallet managed by Turnkey, with Solana Devnet for development achievement publication and Solana Mainnet for the intended production chain. Preserve case-sensitive Solana addresses and transaction signatures as text; never use EVM-only address formatting or assume an EVM contract. Defer the production RPC host, issuer policy, signing quorum, fee funding, and achievement/program representation to Phase 19 design. Devnet is test evidence, not a permanent production achievement record.
- LiveKit Cloud for screen-share media transport. Backend-issued match-scoped publisher tokens permit only the assigned approved screen/audio sources; anonymous viewers receive short-lived subscribe-only tokens with data publishing disabled. Room names and credentials are broadcast infrastructure, never game rooms.
- Start with two simultaneous broadcasts and 100 viewers per match. This is a planning operating target, not a tested capability or a promise that a free tier covers it. Check project quotas, participant minutes, transfer costs, staff capacity, and an approved budget before launch sizing.
- Broadcaster support: desktop Chrome/Edge with an approved external gameplay view. Capture/audio behaviour must be tested on the actual staff devices. Mobile gameplay can be displayed through staff-controlled external mirroring tools; no specific mirroring tool is assumed available.
- Default delivery is live WebRTC with no enforced competitive delay. Events requiring an enforced delay cannot publish until an appropriate delayed pipeline is implemented and tested; a client-side playback offset is not an integrity guarantee.
- In-app notices plus Resend email for essential operations, using provider idempotency and internal delivery records. Email failure never changes admission, deadlines, or a result.
- Private S3-compatible object storage for optional staff audit media; select the host/region with deployment sizing. No public evidence bucket or permanent replay storage.
- Agreed targets: responsive viewer/player/organiser pages; keyboard-accessible controls and WCAG 2.2 AA; 99.5% monthly availability; encrypted daily database backups; recovery within four hours; at most 24 hours of database loss. Additional performance recommendation: API p95 under 500 ms for ordinary reads at the agreed load (excluding media/provider calls). These are release validation targets, not measured results.
- No paid service subscription, production deployment, or invented monthly cost ceiling is authorised by these planning selections. A budget and hosting region remain release-sizing inputs.
- Additional release sizing recommendations: 720p/30 fps for the initial staff feed and p95 glass-to-glass latency under five seconds on the declared staff/viewer network. Measure capture, media transfer, provider quotas, and unit costs during Phase 16; publish a cost estimate and obtain a spending ceiling before paid launch resources are provisioned. Until then use local/test workloads only. These recommendations do not imply an accepted budget or a demonstrated stream target.

## 5. Match-day runbook

1. Publish the rule version, admit eligible teams, recheck capacity, and resolve outstanding applications/offers.
2. Snapshot/lock rosters and publish the reviewed draw. Check byes, coverage, stage sizes, and qualification targets.
3. Schedule matches in UTC with local timezone presentation. Check team/player/staff/broadcast overlap, preparation time, and match duration. Assign a host, spectator/broadcaster, auditor, and independent official verifier.
4. Staff arrange actual gameplay externally. Supply private room/invite notes only to authorised participants/staff. Check attendance against the locked lineup.
5. Spectator opens the approved external view. Preview the selected capture source and available audio; remove desktop notifications, private messages, room credentials, and admin dashboards from capture.
6. Create a private publishing session for the stable match ID, begin capture, and check playback from a separate anonymous viewer. Publish live state only after that check.
7. Auditor watches the actual game and records score/placement, participants, observed basis, incidents, and optional permitted audit material. Saving a draft has no official effect.
8. Independent verifier checks scores, rule version, participants, observation reliability, and conflicts of interest. Finalise through one transaction, preserving actor/time/revision and emitting duplicate-safe downstream work.
9. Publish verified outcomes; calculate standings and advancement from those exact revisions. Hold disputed or missing observations for review before affected progression.
10. End the broadcast independently. Keep `/matches/{matchId}` useful with schedule/status or verified results after the stream ends. Close the season only after final placements, disputes, history snapshots, and achievement authority are resolved.

## 6. Failure and correction procedures

- Stream fails, observation remains reliable: mark the stream interrupted, reconnect/replace its session, retain the match URL, and continue auditing. Do not invent, erase, or finalise a score from stream state.
- Observation becomes unreliable: mark the match under review, record the missing basis, pause affected progression, and apply a documented replay/reschedule/cancel/ruling policy. A stream being available is not proof of an outcome.
- Draft is wrong: create/edit an authorised draft with stale-version checks. Verified result is wrong: create a new revision, preserve the old one as superseded, preview downstream effects, and resolve already-started downstream matches explicitly.
- Withdrawal before lock: release the accepted slot and offer the next eligible waiting team. Withdrawal after lock: use the event's rules; do not silently redraw played or live matches.
- Unsafe feed: revoke/take down publishing access, mark the session unavailable/cancelled, notify staff, and assess competition impact separately.
- Provider timeout: retry with an internal effect key and provider request reference. Reconcile uncertain outcomes before repeating an external action. A failed email/wallet/award operation cannot roll back verified competitive history.

## 7. Rehearsal record and remaining gate

The real staff rehearsal is **not yet performed**. A written scenario is preparation, not evidence of working capture or reliable observation.

Required setup: one staff observation device with an actual external gameplay view; an assigned broadcaster/auditor; a different official verifier; a separate anonymous viewer device/browser; a representative match; the chosen capture/audio path. Before UI phases exist, score-entry steps may be exercised with a signed worksheet, explicitly labelled a manual rehearsal rather than a working dashboard.

Record event date, staff identities/roles, device/OS/browser versions, external observation tool, capture source, audio behaviour, watch URL or provider test-room reference, start/end/reconnect observations, original score worksheet, verifier signoff, incidents, and corrective actions. Do not put secrets in the evidence record.

Pass checks: observer can identify all placements/scores; approved source reaches the separate viewer; private material stays outside capture; disconnect/reconnect retains match identity and cannot change the score; missing observation is routed to review; a second reviewer validates the entered outcome.

P01-03 remains open until the user/operator supplies this observed evidence. Phase 16 later proves the complete implemented capture-to-public-page path; Phase 20 proves the full production-readiness journey.

## 8. Reference checks

Primary documentation checked on 2026-11-16:

- [Turnkey authentication overview](https://docs.turnkey.com/features/authentication/overview): verify exact login/recovery configuration in Phase 4.
- [LiveKit screen sharing](https://docs.livekit.io/transport/media/screenshare/): source selection/audio depend on device and browser.
- [LiveKit token grants](https://docs.livekit.io/frontends/reference/tokens-grants/): publisher and subscribe-only access.
- [LiveKit quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/): verify actual project limits before sizing.
- [Resend idempotency](https://resend.com/changelog/idempotency-keys): provider deduplication complements internal delivery tracking.
- [Solana clusters](https://solana.com/docs/references/clusters): development and production network distinction; production RPC sizing remains a later decision.

## 9. Team and eligibility operating settings

The local P07/P08 implementation uses configurable title defaults of 168 hours for invitations and 24 hours for ownership offers. Ownership acceptance requires a recent sign-in/current trusted proof. Historical names stay reserved to the stable team ID. Preparation policies admit eligible newcomers without prior-age/match/points/qualifier requirements; championship activity uses verified platform lineups and selected organiser categories. Accepted-entry readiness failures create explicit holds and retain the slot until a recorded resolution/release. Staff procedures and later-phase checkpoint/result integration contracts are documented in `docs/TEAMS_ELIGIBILITY.md`. These local defaults and tests do not close the external observation rehearsal or deferred live Turnkey gate.
