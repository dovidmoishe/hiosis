# Public discovery and lasting match pages

Hiosis exposes the audience experience in the existing Next.js application. No login or wallet is required to discover a published event or watch an available approved feed. Game labels remain metadata; there is no game API, game login or automatic result retrieval.

## Routes and navigation

- `/` previews real published events through the public API and links into discovery. An API outage is presented separately from an empty competition calendar.
- `/tournaments` searches tournament/game names, filters game, organiser category and all/live/upcoming/completed/cancelled states, and paginates 12 events at a time. Search treats wildcard characters literally. Invalid filters can be reset; no-results and unavailable states are distinct.
- `/tournaments/:id` shows origin, organiser, title, dates, format/roster rules, accepted teams, published stage schedules and approved standings. Applications and organiser operations remain at `/competitions`; public detail links there and to personal readiness.
- `/matches/:id` is the canonical, stable watch page: match identity/stage, team or pending qualification slots, schedule/timezone, stream state, verified result/progression, tournament context and shareable URL.
- `/broadcast/watch/:id` renders the same watch page and remains valid for previously distributed links. It does not redirect a viewer to a stream-session URL. Stream replacement never changes either match route.
- Existing operations and competition workspaces link to their public pages. The primary Tournaments navigation now opens public discovery.

Pages use the existing Hiosis fonts, red/white/charcoal styling and Hugeicons. Times render explicitly in UTC on the server and in the browser's local timezone after hydration, with the timezone included. Keyboard-accessible links, filters, sharing, disclosures, table scroll regions and native video controls are retained across responsive layouts. Sharing copies the canonical `/matches/:id` URL and provides a selectable link when clipboard access is denied.

## Public API and visibility

NestJS owns public read projections:

- `GET /api/v1/public/tournaments?query=&gameId=&category=&status=&offset=`
- `GET /api/v1/public/tournaments/:id`
- `GET /api/v1/public/matches/:id`

The restricted Next.js `/api/public/...` proxy accepts only these GET routes and validated filters. It forwards no application cookie or Authorization header, so stale login cookies cannot turn an anonymous view into a private request. Server-rendered reads use the same API without session credentials. Responses use `no-store`; match context/results refresh every 15 seconds while visible and on focus, and broadcast status refreshes every five seconds. A page that ceases to be public removes its player/context. Result refresh failures mask the result rather than presenting stale scores as current.

Only published, non-draft competitions are public. Active events require a currently published/available title and approved, unsuspended publisher/title authorisation where applicable. Published completed, archived or cancelled events remain historical records when titles or publishers are retired. That history exception never authorises a live feed. Disabled/anonymised community owners use a neutral public organiser label; private identity/account fields are not selected.

Match visibility requires an actually published draw slot. Future qualifiers/byes have labelled placeholders instead of invented teams or automatic scores. Superseded draw matches remain available as cancelled historical matches; unpublished draw matches remain private. Private cancellation reasons are not part of the public match projection.

Legacy `competitions/list`, `competitions/public/:id` and `operations/public/:id` now use the same safe projections, retaining their compatible public fields. The previous full tournament/rule row projection has been removed. Public payloads exclude owner/account identifiers, email, Turnkey/wallet references, staff assignments, room access, audit observations/reasons, internal configuration keys, draft/rejected scores, result metrics, standing tie-break notes and provider/publishing/recording references.

The rulebook exposes allowlisted published policy fields. Qualifying-event links include only same-title events that are themselves public; unpublished/unknown qualifier identifiers are not exposed. Personal eligibility and private preparation history remain in the protected readiness dashboard.

## Results, standings and streams

Public result rows come only from the current verified revision under a published rule version. A result under appeal is labelled as under review; correction drafts never replace the public source. Qualification is read from non-superseded progression decisions tied to a current verified result, not inferred from score size or a raw entry flag.

Standings require a current, published snapshot with verified published sources. Superseding/rejecting a source suppresses the old snapshot until a replacement is published. Snapshot finals, points, placements and qualification remain scoped to their own tournament/category. No community result is merged into an official season here.

Stream readiness/live/interrupted/ended/unavailable/cancelled states are presented independently of match status. Live badges recheck heartbeat freshness, the original publisher session, trusted staff verification, current match role, title/publisher authority and configured transport. Public playback receives subscribe-only tokens from the existing broadcast service; viewers never capture screens or publish tracks. A feed/session change disconnects the old viewer room and offers the current feed at the same match URL. Provider/client errors offer a safe rejoin path. See REVIEWS_BROADCAST.md for server configuration, signed webhooks, worker shutdown/retry, leases and actual-provider acceptance.

The accepted launch policy has no recording. Watch pages therefore expose no replay URL/button. A private `recordingRef`, even with an unexpired retention timestamp, is not public replay approval or a delivery path. Missing or unpublished resources return 404 from the public API and render a single-shell not-found page. Next.js may return HTTP 200 once a page response has started streaming; its not-found UI then includes a noindex robots tag. Browser verification checks the UI/noindex and the API status separately.

Public replay delivery requires a separately selected, approved and verified retained-media capability; never expose an internal recording reference directly.

## Verification and remaining gates

`pnpm test:server` exercises real NestJS/PostgreSQL public reads, anonymous access, strict filters, literal search, pagination, current broadcast authority, private-field sentinels, draft exclusion, cancelled/archived history, published progression and stale-standing suppression. The P17 tests explicitly seed historical verified sources/snapshots to isolate reader regressions; additional P13/P14 tests and `smoke:mvp` now exercise actual producers.

After production builds, `pnpm smoke:public` creates a disposable loopback PostgreSQL database and temporary API/web servers on 4101/4100 (refusing occupied ports). It uses real application APIs for tournament/admission/draw setup; initial sessions, publisher approval, result/progression/final-standing records and provider-state changes are explicit fixtures. It covers anonymous discovery/category/search, actual public links, old/canonical match routes, keyboard sharing, mutable page states, privacy/forged-cookie isolation, empty/404/cancelled views and 320/390/768/1440px layouts. Local screenshots live under ignored `.local/public-captures/`. No real LiveKit transport is claimed by state fixtures.

**Open gate:** complete P16's actual external observation/capture/audio, LiveKit delivery/reconnect/takedown and agreed capacity rehearsal, together with real Turnkey identity. Verified producers and the local season-to-public-final journey are now implemented; see MVP_WORKFLOWS.md. P17's local pages/projections can be delivered while these inherited acceptance gates remain open; do not call the phase operationally complete on fixture evidence alone. No migration, recording service or production deployment is introduced by this phase.

Local verification on 2026-11-24 passed 67/67 native server integration checks, 19 API and 3 web unit checks, both application lint checks, API typecheck and both production builds. `pnpm smoke:public` and the existing `pnpm smoke:reviews` regression passed. The public rehearsal waits for loaded content before checking 320/390/768/1440px layouts, stresses long title/team/event labels and a middle pagination page with both navigation controls, and saves six visually reviewed desktop/mobile captures. It also verifies that an unpublished title cannot mint a playback grant through a previously known match URL. These are local results; CI execution and provider transport acceptance are not claimed.

Official season history is available at `/seasons/:id`, linked from official tournaments. It exposes only published official competitions for that title/season, keeping each table independent. Unpublished seasons return no public record.
