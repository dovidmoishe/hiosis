# Title catalogue and player profiles

The catalogue describes tournament defaults. It does not connect to a game, discover multiplayer capabilities, import statistics or verify an external account.

## Publish a title

1. Provision `titles:manage` plus platform `admin:access` for an existing staff account through controlled staff management. Complete the trusted passkey check.
2. Open `/admin/games`, enter a name/unique slug and optional description, and configure minimum/maximum roster, actual match lineup, substitutes and required active members. A roster is 1–100; lineup must fit the minimum, maximum equals lineup plus substitutes, and active members must cover the lineup without exceeding maximum roster.
3. Select single elimination, placement heats, or both. These are the launch format identifiers, independent of title names. Optional active team capacity is 1–100,000; blank means unlimited. Seasonal participation limits remain separate.
4. Save a draft, or explicitly publish after review, with a reason. Only published, unarchived titles appear on `/games` and accept new selections/handle submissions.
5. Editing requires the current version. A stale editor must reload; duplicate slugs and capacity below existing allocated slots are rejected. Choosing Save draft removes the title from new activity; Publish makes reviewed defaults available. Existing tournament rules and roster snapshots remain intact.
6. Archive a retired title with a reason after any announced/live tournaments have completed or been cancelled. Active competitions block archival so existing staff operations remain available. Existing profiles/history remain available; new selection and handle reviews stop. Republish a reviewed title using the same stable ID when appropriate.

Title changes write an atomic audit record. No real title or staff authority is created by installation/seeding. The development seed remains a labelled unpublished fixture.

## Select and maintain a player profile

Players browse `/games`, sign in and choose Add to my games. Repeated selection preserves one profile per player/title. The player enters an optional handle and submits it for staff review. Editing a confirmed handle clears that confirmation and appends a new version; an unchanged confirmed handle remains confirmed. A rejected handle can be resubmitted. IDs and previous decisions survive edits, title archival and team departure.

The profile shows basic account/handle/confirmation preparation, verified played-match count (actual lineups; forfeits, disqualifications and cancelled outcomes do not add to this counter) and current team context. Expand sections for membership, locked-roster competition entries, verified lineup results, published final placements, attributable achievements, team activity during membership, recorded eligibility checks, applicable active suspensions and handle history. Earlier records are paginated. An eligibility snapshot is not a fresh evaluation; full current eligibility is available in `/readiness` and team controls; operational result producers remain later phases.

Present membership does not give a newcomer old player results or team-award attribution. Draft/superseded results, superseded standings, revoked awards/issuers, internal result reasons, operational JSON and signing references are excluded. Official/community/publisher results remain labelled rather than merged into an official ranking. The page clears private content at application expiry or rejected authentication.

## Confirm or request a correction

- Platform reviewers need explicit `profiles:confirm` and `admin:access`, with fresh trusted passkey proof, at `/admin/profiles`.
- Approved organisation owners or organisation-scoped `profiles:confirm` staff use `/organiser/profiles`; membership, current approval and explicit title authorisation are required. Removing permission, membership, approval or title authorisation denies further access.
- Select a review workspace, read the submitted title/handle and perform the authorised internal manual check. This confirms the submitted Hiosis record; it does not prove ownership of an external game account.
- Confirm or request a correction with a reason against the exact profile version. Self-confirmation and stale/concurrent review are denied. A handle edited while staff were reviewing must be loaded and reviewed again. The player can see the decision/reason in history.
- This phase does not deliver email/in-app notification transport; Phase 18 owns delivery. The profile remains the source of review status.

## Interfaces and verification

NestJS `src/catalogue` owns public metadata projection, title writes, own-profile selection/edits/context and scoped review. The Next `/api/catalogue/*` gateway allowlists routes, holds bearer credentials server-side, enforces canonical-origin JSON writes and bounds bodies. All authority is rechecked by NestJS. Future tournament publication uses `CatalogueService.publishedTitle` before snapshotting defaults; the API is not a game adapter.

Use `pnpm verify`, `pnpm test:server` and `pnpm smoke:catalogue`. Native tests replace only the Turnkey network boundary. The catalogue browser script runs real production Next/Nest against a newly created disposable local PostgreSQL database; it inserts initial test users/sessions, then exercises application endpoints through the UI. It closes its servers and drops only that generated test database. Existing auth/admin scripts separately cover custom auth and virtual WebAuthn. None of these establish the deferred live Turnkey acceptance or production release.
