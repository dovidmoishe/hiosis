# Acceptance evidence and open operational gates

Updated 2026-11-25. Numbers refer to PRD section 25. "Local" means application checks with disposable databases and explicit initial identity/provider fixtures. It does not establish a deployed or live-provider acceptance result. The local build board remains the delivery source of truth.

1. Signup/linked wallet: custom Turnkey adapter and auth checks implemented; real Turnkey rehearsal deferred.
2. Interrupted provisioning: native timeout/reconciliation and duplicate-wallet checks; live restricted-provider policy acceptance deferred.
3. Title/team/invitation/request journey: native P06/P07 and `smoke:teams`.
4. Registry/roster capacity: native concurrent team creation and membership checks, separate competition capacity.
5. Independent title context: native P06/P08 game isolation and profile-history checks, no external game-account lookup.
6. Publication/configuration: native P09 official/community/publisher scope checks and `smoke:competitions`.
7. Eligibility/windows/override: native P08/P10 guards and deadline tests; `smoke:mvp` includes platform late-application UI before lock.
8. Timely review after closing: native P10 explicit deadline closure/reopening regression.
9. Approval separate from application: native admission queues and production competition/MVP rehearsals.
10. Concurrent capacity/duplicates: native P10 final-slot races and independent pending offer reservations.
11. Waiting list: native FIFO, concurrent offers/acceptance, expiry, withdrawal and reminder checks. Real email receipt deferred.
12. Readiness change resolution: native P08 checkpoint/case/substitution checks and P12 actual start guards.
13. Recorded pairing: deterministic planner checks, native P11 publication and `smoke:operations`.
14. Byes/ties: native actual P13/P14 producers, multi-match heats, extra audited tiebreaks and their correction invalidation.
15. Scheduling/staff: native resource/team/staff overlap races and production operations rehearsal. Real operating staff/device coverage deferred.
16. Pre-start replacement: native P15 fingerprint/roster/replacement checks preserve cancelled historical draws and match IDs.
17. Played history: native P15 denies blind replacement; corrections require explicit downstream replay IDs and retain prior actual times/results.
18. Stable anonymous routes: `smoke:public` and `smoke:mvp` exercise canonical/public aliases, finals and missing/cancelled pages. Actual media delivery deferred.
19. Staff capture to independent viewer: SDK/authority and synthetic capture checks only. Actual observation, browser picker/audio and LiveKit delivery deferred.
20. Stream states/reconnection: native broadcast leases/webhooks and public UI fixtures preserve sporting state/URLs. Actual transport reconnection deferred.
21. Two live matches/100 viewers each: local slot-capacity/credential-isolation checks only. Provider quota, cost and load rehearsal deferred.
22. Public privacy: explicit projections, native private-field sentinels and production anonymous BFF checks.
23. Assigned staff score entry: actual result desk/UI and native producers with written staff observation; real external gameplay observation rehearsal deferred.
24. Invalid/unpublished results: unit/native validation, public draft exclusion and no premature series advancement.
25. Independent verification/idempotency: actual native/browser producers, own-audit denial, stale/repeated requests and duplicate-safe progression/awards.
26. Progression states: verified rule calculation, unreleased/released entries, no arbitrary ID sporting tiebreaks. No game statistics imported.
27. Finals: actual official championship and separate placement-heat producer checks; public final and independent official season table.
28. Corrections: real semifinal correction after a played final, new replay IDs, superseded sources/effects/standings and revoked off-chain awards. On-chain correction references deferred.
29. No-show/replay/observation: native operations guards, dedicated reviewed-unplayed-forfeit test and mandatory written observation. Actual staff rehearsal deferred.
30. Tournament ownership: native P05/P09 approved organisation/title restrictions and moderated verified-account creation.
31. Scope/issuer separation: native resource/conflict checks, independent season tables and frozen issuer/category/award-type guards.
32. History: public team/season records and verified off-chain awards preserve locked rosters, stable identities and inactivity history. On-chain milestone deferred.
33. Inactivity/reactivation: native policy endpoint, warning/response, accepted-entry protection, slot release and capacity-checked reactivation.
34. Recoverable failures: native wallet ambiguity, email retry/inbox retention, priority broadcast shutdown and durable work inventory; real provider outages and on-chain publication deferred.
35. On-chain publication: deliberately open. Solana issuer/program or record representation, signer/RPC/funding, publication attempts, ambiguous retry and correction references require the deferred achievement work and Devnet/provider acceptance.

Additional release evidence: `smoke:mvp` includes loaded responsive and automated axe checks; `smoke:backup` exercises authenticated encryption/tamper rejection and a disposable PostgreSQL dump/restore. Actual assistive technology/device review, production backup/key recovery, four-hour recovery/24-hour data-loss targets, 99.5% availability, deployment configuration/monitoring and authorised release remain open. See `LAUNCH_RUNBOOK.md`.
