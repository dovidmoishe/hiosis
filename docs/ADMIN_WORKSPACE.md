# Hiosis administration workspace

The administration UI stays in `apps/web`, shares the existing Hiosis identity and uses a separate layout. The public/player pages now live under `apps/web/app/(platform)/`; their URLs are unchanged. Root layout owns HTML/fonts; platform and admin layouts own their respective navigation and main region.

## Delivered interface

- `/admin`: platform record totals from PostgreSQL, current session state and permitted workspace links.
- `/admin/staff`: paginated active permission inventory and staff management, requiring `staff:read`.
- `/admin/activity`: paginated audit metadata, requiring `audit:read`. Raw audit payloads, emails, provider identities and private operational details are excluded. Permission-change events expose the author display name and recorded reason to authorised audit readers.
- Separate dark navigation, white/red control-room panels, Hugeicons, responsive states, keyboard skip navigation and keyboard-scrollable staff records.
- Signed-out, missing-permission, passkey verification, service failure, loading and missing-page states. Future tournament/match controls are labelled planned; no seeded figures or fake live operations appear in the runtime dashboard.

## Access boundary

Platform admin data and management endpoints require a verified application session and a current, exact platform-scoped `admin:access` grant. The shared passkey verification endpoints also serve scoped organisers and grant no platform authority. `AccessService` resolves exact platform/team/tournament/organisation grants without inheritance or wildcard escalation. Authentication itself supplies no role. Ownership checks, approved organisation management and exact resource delegation are implemented by the governance service. Team ownership grants team management; community event ownership grants own-event management; official ownership grants no implicit staff capability. Platform managers can provision roles without inheriting score, broadcast, verification or issuance powers.

`GET /admin/access` returns only the caller's display name, platform capabilities and verification expiry. It does not open protected records. Other reads require recent staff passkey verification. Staff/audit reads additionally require their own explicit capability. Existing capability-protected platform operations also require the recent staff verification in the resolved principal.

The server renders admin data by forwarding the HttpOnly application cookie as a backend bearer credential. It never serialises the credential into client props. Each page and each backend operation checks access; the shared layout is not the only guard. Fetches are uncached, and React request-local deduplication never shares access between requests. The browser hides expired workspace contents and requests fresh access state; NestJS remains authoritative.

The allowlisted `/api/admin/*` gateway forwards only known reads and the two verification actions. Writes require the canonical origin and JSON, are bounded to 24 KB and forward the server cookie rather than caller-supplied authorisation. The gateway allowlists staff search/grant/revoke actions; NestJS checks an explicit platform `staff:manage` grant and recent passkey verification for each. No arbitrary proxy or client-controlled identity is provided.

## Staff passkey verification

1. A staff member signs in through the existing custom Turnkey flow. Platform or resource authority is explicitly provisioned; proving a passkey alone grants no authority.
2. Before initial provisioning, enrol a passkey through the account dashboard. Provisioning snapshots registered credential IDs and key hashes. Later provider enrollment does not silently update privileged trust; replacement credentials require the two-review recovery process below.
3. `POST /admin/verify/options` looks up this identity's current Turnkey authenticators and creates a one-minute, session-bound challenge. Five challenges per session/minute are allowed; requesting a replacement invalidates previous unused challenges.
4. The browser performs a user-verified WebAuthn assertion using the registered credential.
5. `POST /admin/verify` consumes the challenge, looks up the registered key again and validates the signature, exact RP/origin, challenge, user presence, user verification and counter using SimpleWebAuthn. Cross-origin assertions are rejected. Turnkey base64url COSE EC2 and hexadecimal SEC1 P-256 keys are normalized for verification; unsupported formats fail closed.
6. Counter updates are serialised by user across sessions. An altered key for an existing credential ID is rejected. Zero counters remain supported for authenticators that do not increment them.
7. The live session is rechecked, verification is capped at five minutes/application expiry, and `staff.passkey_verified` is recorded without assertion/key/session-token payloads.

Forward migration `apps/api/lib/db/migrations/0005_wooden_brood.sql` adds staff verification expiry to application sessions and adds session challenges/credential counters. No private keys or passkey registration authority move out of Turnkey. Scoped organisers use the same verification endpoint; subsequent resource operations separately recheck their own grants. Rehearse the real provider's registered-key representation and actual browser passkeys before release; local fixture tests are not that acceptance.

Use a canonical **localhost hostname** for local passkeys, or an HTTPS domain in production. Browser WebAuthn RP checks reject raw IP addresses as relying parties. Keep API `WEB_ORIGIN` and frontend `WEB_ORIGIN` aligned with the actual web URL.

## Staff management and initial provisioning

Managers need explicit platform `admin:access`, `staff:read` and `staff:manage` grants and a recently verified passkey. They can search by display name or exact email (only IDs and display names are returned), select an account, choose an allowlisted capability and exact scope, and enter a reason. Non-platform scopes use an existing team, tournament or organisation UUID. Resource existence and capability/scope compatibility are checked by NestJS. Grant recipients must be active, email-verified, linked to a current Turnkey identity and have a registered passkey. Managers cannot grant themselves permissions.

Grant and revoke operations take one shared transaction advisory lock, recheck the manager's current session/grants inside that transaction, and write the change and audit event atomically. Duplicate grants/revocations are safe no-ops. Revoking `admin:access` or `staff:manage` preserves another active linked account holding both capabilities; simultaneous changes cannot remove all managers. Subsequent requests use current grants. Platform staff management is deliberately a global administrative power; a resource-scoped `staff:assign` grant does not open it. Approved organisation owners and eligible community event owners can delegate exact resource capabilities through `/organiser`, without global admin access. Delegated staff need `staff:assign` and the capability being delegated. Team grants use team ownership/management. Global managers use `/admin/governance` or the explicit global staff tool.

The initial administrator is provisioned only through the operator CLI, after configuring Turnkey and enrolling the intended existing account's passkey:

```powershell
pnpm --filter @immortalz/api admin:bootstrap EXISTING-USER-UUID "Initial administrator setup"
```

A compiled deployment can run `node dist/lib/admin-bootstrap.js EXISTING-USER-UUID "Initial administrator setup"` instead. The command uses backend configuration, validates the existing verified identity and registered passkey, takes the same lock, refuses an existing active platform administrator, and grants the platform capability set with system audit events identifying the target and operator-supplied reason. It creates no user, bypasses no login and does not issue a session. Run it from a controlled operator environment. It is not exposed as an HTTP action. This delivery has not run it against a real account.

Platform capabilities: `admin:access`, `staff:read`, `staff:manage`, `audit:read`, `operations:read`, `titles:manage`, `profiles:confirm`. Team: `team:manage`. Tournament: `tournament:manage`, `staff:assign`, `broadcast:publish`, `scores:edit`, `results:verify`, `disputes:resolve`, `achievements:issue`. Organisation: `organisation:manage`, `staff:assign`, `tournaments:create`, `profiles:confirm`. These grants do not implement future tournament/broadcast/score workflows themselves.

## Organisation and match governance

`/admin/governance` requires platform `admin:access`, `staff:manage` and a recent trusted passkey proof. Create a pending organisation for an existing verified account with an enrolled passkey, record approval and authorise each active title separately. Pending/suspended organisations cannot operate publisher tournaments. Owners can update their approved organisation name and delegate organisation capabilities. Member removal revokes that member's organisation grants. Restore/approve and title authorisations require platform management. Public `GET /governance/public/organisations` returns only approved, unsuspended ID/name/slug records, with no owner, staff, emails or internal state.

`/organiser` shows only the signed-in user's own organisations and staff-assignable events. Approved owner/scoped permissions open management actions after passkey verification. Exact-email staff lookup returns only an account ID/display name and first checks resource authority. Self-grant is denied; revoked/disabled accounts can still have their grants removed. All commands record a reason and atomic audit event. Protected commands recheck session, resource, title and issuer authorisation inside the shared transaction lock; UI controls cannot override the server.

Tournament capabilities remain separate from per-match assignments. Managers explicitly assign host, spectate, broadcast, audit, verify or resolve_dispute for each match. Current staff assignments are listed with individual revoke controls. Assignment and use reject reviewers who own/play for a participant team, including players in the historical match roster who subsequently left. The auditor and verifier must differ, and anyone who authored a score revision cannot verify it. An assignment is confined to its match and role. Platform management has no automatic match role. Publisher suspension or title revocation blocks further use immediately.

`AccessService.resource` and `GovernanceService.matchPermission` are the reusable server boundaries for later tournament, broadcast, scoring, dispute and achievement APIs. Those later services must call them within the operation transaction. Role assignment does not implement streaming, scoring, advancement or on-chain issuance.

## Two-person privileged recovery

1. If the old staff passkey is lost, use ordinary email sign-in to open the account dashboard and enrol the intended replacement passkey. This email session cannot perform staff operations using the unapproved key.
2. Start recovery in the same browser. The API verifies the email and browser-key possession, captures the current provider credential ID/hash snapshot and creates a 24-hour review. It returns a reference with no session/token or new cookie.
3. Two different current platform managers independently confirm the person's identity and intended replacement fingerprints outside email-only proof. In `/admin/governance`, compare the browser and passkey fingerprints, then record approve/reject and a reason. The requester cannot review themselves; repeated approval by one reviewer remains one vote. Before consumption, a reviewer can change their earlier approval to a rejection, which closes the request. No automatic notification delivery is claimed before Phase 18.
4. After approval, request a fresh email code in the same browser if the original code expired. Keep its browser storage/key intact; sign-out clears it. Consumption rechecks two current active reviewers, exact identity/browser key, expiry and unused state while serialised against grant revocation. Rejected/expired reviews never issue a session.
5. Successful recovery consumes approval once, trusts only the approved credential snapshot, preserves account/wallet/history and revokes previous application sessions. A key added after the snapshot cannot gain privileged trust from that approval. The user must complete a fresh trusted passkey proof before privileged operations.

Migration `0006_wide_the_stranger.sql` adds the review/approval records; existing organisation, title, grant, membership and match staff tables support governance. Local tests cover these workflows; live Turnkey credentials/provider-key representation/policies and the Phase 4 rehearsal remain P04-07/P05-09. Real observation/capture rehearsal remains P01-03. No real staff bootstrap, production deployment or completed future competition workflow is claimed.

## Verification

- `pnpm verify`: lint, typecheck, existing unit checks, empty-engine migrations/constraints and production builds.
- `pnpm test:server`: actual NestJS/PostgreSQL sessions/grants and cryptographic WebAuthn assertions, with only the Turnkey network boundary replaced. Staff scenarios use distinct simulated signup-client IP keys so unrelated cases do not exhaust the ordinary login limiter; the production quota and dedicated quota tests are unchanged.
- `pnpm smoke`, `pnpm smoke:auth`: public/player/auth regressions after the route-group move.
- `pnpm smoke:admin`: production Next.js with an isolated loopback upstream fixture and a Chromium virtual authenticator. Covers the real custom verification UI/BFF, organisation create/approve/title access/delegation, match assignment and recovery review forms, private layouts, direct-route denials, 320/390/768/1440px screens, origin/body/route restrictions, credential isolation and outage state. Fixture totals are used only in this test script.
- CI includes all three browser scripts. Local verification does not claim hosted CI or production deployment.

Primary contracts: [Next.js route groups](https://nextjs.org/docs/app/api-reference/file-conventions/route-groups), [SimpleWebAuthn verification](https://simplewebauthn.dev/docs/packages/server), [Turnkey registered user/authenticators](https://docs.turnkey.com/api-reference/queries/get-user). The installed Next.js, Turnkey and SimpleWebAuthn types/source were also reviewed.

Local cold-start note (2026-11-23): loading NestJS alone took about 42 seconds on this Windows session. The public smoke harness uses a bounded three-minute readiness deadline rather than the previous roughly thirty-second connection-refused loop. This is a test-startup allowance, not a measured production latency target.


## Title catalogue and handle review

Phase 6 adds `/admin/games` for explicitly permitted title editors and `/admin/profiles` for platform handle reviewers. `/organiser/profiles` supplies the same review UI within approved organisation/title scope. `titles:manage` and `profiles:confirm` are distinct platform capabilities; organisation `profiles:confirm` remains exact and requires active membership/ownership, approval and title authorisation. The initial bootstrap includes the current platform catalogue, while existing staff receive changes through an independent authorised manager. See `docs/CATALOGUE_PROFILES.md`. No game SDK or identity lookup is introduced.
