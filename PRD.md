# Hiosis — Product Requirements Document

**Version:** 6.8 - Verified results, progression and local MVP operations
**Updated:** 2026-11-25
**Product:** Hiosis — competitive platform by Immortalz Gaming  
**Tagline:** Same games. Bigger possibilities.

## 1. Purpose and authority

This document consolidates the original version 4.0 requirements and the subsequent product discussion into one implementation reference. It defines product behaviour, operational workflows, permissions, and acceptance criteria. Detailed entities, relationships, database schema, APIs, and implementation tasks will be designed after this PRD.

The latest product decisions take precedence where they change earlier requirements:

- **Connected knockout fixtures (2026-12-06).** An explicitly configured game host can report its own finish directly to Hiosis. The host authenticates a fixture-scoped POST with an event ID, both teams, scores and outcome. A decisive event publishes the result and advances the bracket automatically. A draw keeps trading closed and requires a replay on the same fixture. Only a decisive finish can trigger winner settlement. Staff observation and independent score verification apply to unconnected fixtures. Broadcasting and the existing market challenge and appeal periods remain independent.

- **Hiosis is the public product brand, under Immortalz Gaming.** Use the supplied flyer's faceted red/black logo direction and messaging: "Bridging Web2 gamers into Web3 gaming" and "Same games. Bigger possibilities." Present Solana as the selected blockchain network, without implying a commercial partnership. Immortalz Gaming remains the parent/operator; historical requirements and internal identifiers may retain that name.

- Use **Turnkey for user signup, authentication, and embedded wallet management**.
- Build Immortalz's own authentication UI and components. Turnkey supplies headless authentication and wallet infrastructure; do not use its UI kit or hosted login screens.
- Operate independently of the games: game titles are organiser-maintained metadata, not connected services. No named game is a mandatory launch dependency, and the previous fixed-title launch plan is superseded.
- Do not build game API/SDK connections, linked game-account authentication, automatic room creation, imported ranks/statistics, or automatic result retrieval. Staff arrange and observe gameplay outside Immortalz, stream an approved view, and enter the results inside Immortalz.
- Allow eligible users to create their own tournaments, alongside official Immortalz tournaments and approved game/publisher tournaments.
- Teams **apply during a tournament's registration window**. Authorised organisers review applications and approve teams within the configured participant capacity. Eligibility alone does not automatically accept a team.
- Provide administrative tools for draws, seeding, heat/bracket placement, match scheduling, score entry, progression, and controlled rebalancing of match tables.
- Assign authorised administrative staff to spectate/audit matches and broadcast an approved gameplay view through screen sharing.
- Give every match a stable unique ID and public shareable watch page where viewers can watch its available live stream.
- Use **staff-entered, manually audited results**. Player result submissions, player screenshot uploads, and opponent confirmation are not the normal result-verification workflow.

The underlying version 4.0 requirements remain in scope unless explicitly changed here. This version supersedes named-game launch assumptions and all optional game-integration requirements from version 5.0. Turnkey, broadcast delivery, and other platform infrastructure remain separate from the games. Open decisions are listed in section 27.

## 2. Product overview and objectives

Immortalz is an independent tournament platform connecting players, teams, gaming communities, viewers, and organisers. Gameplay happens outside the platform. Immortalz creates tournaments, pairs teams, schedules matches, coordinates staff observation and broadcasting, records audited results, and preserves competitive history.

The platform must let:

1. Players register, maintain platform profiles and manually entered game handles where needed, and receive an embedded wallet.
2. Players create and manage teams for specific games.
3. Teams build eligibility through measurable competitive participation.
4. Users, Immortalz staff, and approved organisations organise tournaments.
5. Teams apply for tournaments and receive admission decisions.
6. Staff arrange draws, run matches, broadcast gameplay, audit outcomes, and record scores.
7. Verified results determine standings, qualification, elimination, and champions.
8. Viewers discover competitions and watch individual matches through public links.
9. Players and teams retain competitive histories and attributable achievements.

Organisers associate tournaments with configurable game/title labels and define roster sizes, formats, scoring, and progression rules in Immortalz. The platform does not connect to those games or require a dedicated adapter for each title. Adding another title must not require a game integration. Launch readiness is evaluated against supported tournament workflows and staff observation/broadcast arrangements rather than a fixed list of games.

## 3. Product scope and boundaries

### 3.1 Included capabilities

- Turnkey-backed onboarding, account access, recovery, and wallet association.
- Player dashboards and independent player profiles per game.
- Team discovery, creation, invitations, join requests, roster management, and membership history.
- Eligibility progression, team activity, active registry capacity, and reactivation.
- Official seasons, user-created community tournaments, and approved game-organisation tournaments.
- Time-bounded team applications, manual approval, waiting lists, and participant management.
- Configurable team pairing, draws, formats, heats, brackets, scheduling, and progression independent of game integrations.
- Scoped administration, spectator assignment, screen-share broadcasting, and public match watch pages.
- Staff audit, score entry, verification, disputes, corrections, and published standings.
- Historical records, achievements, issuer attribution, and selected on-chain publication.
- Relevant notifications and administrative audit trails.

### 3.2 Boundaries

- Immortalz does not connect to game servers, game APIs, or game SDKs and does not read live game state.
- Game-account linking, imported match history/ranks/statistics, automatic in-game matchmaking, and automatic result retrieval are outside the agreed build.
- Pairing means assigning teams to tournament match slots inside Immortalz. Staff and participants arrange the actual gameplay separately using their normal game/client tools.
- Staff observe the match through an approved view, share that view into the platform's broadcast pipeline, and manually enter/audit its outcome. Any room/invite details stored in Immortalz are manually supplied operational notes, not a room-creation integration.
- Ordinary platform activity must not require blockchain transactions or an externally connected wallet.
- Player-submitted score screenshots are excluded from the standard match-results flow. Staff may attach supporting audit material when available; players may raise disputes without gaining authority to enter official scores.
- Entry fees, staking, wagering, token trading, and prize-payout infrastructure are not defined launch requirements. Eligibility must not depend on payment, gambling, or staking.
- Stream recording, replay hosting, public broadcast chat, donations, and advanced broadcast production are not assumed launch commitments; decisions are listed in section 27.

### 3.3 Selected technology stack

- **Frontend:** Next.js for player, team owner, organiser, administrator, and public viewer interfaces. Keep one frontend application in `apps/web/`. Public/player routes use a shared platform layout; `/admin` uses its own staff layout, sidebar, navigation, loading/error/access states and backend-authorised data. Route groups preserve public URLs. A separate admin application or deployment is not required.
- **Interface direction:** a white/silver gaming aesthetic with bold black typography, sharp red accents, angular panels and restrained pixel details, following the supplied Hiosis visual reference. Self-host Barlow Condensed Black for bold display/brand typography and Manrope for navigation, forms, labels and body copy through Next.js local font loading. Use short copy, clear primary actions and generous spacing; use Hiosis product identity with Immortalz Gaming parent attribution. Use a regenerated tactical character based on the supplied flyer in the arena, blended into silver/red panels; replace the shield illustration. Buttons and panels should use consistent angular gaming styling, readable labels and visible keyboard focus. Use Hugeicons for all interface icons, including arrows, navigation, empty states, disclosures and account actions, through a shared component. Keep authentication in one focused form; avoid repeated slogans and numbered explanatory panels. Put secondary wallet/security/account details behind keyboard-accessible expandable controls while keeping important status, errors and actions visible.
- **Workspace:** one root pnpm workspace with the frontend in `apps/web/` and NestJS backend in `apps/api/`. Backend `lib/` remains directly inside its app directory, beside `src/`.
- **Backend:** NestJS for application APIs, business rules, resource-scoped authorisation, and competition operations.
- **Persistence:** PostgreSQL with Drizzle ORM, explicit relational constraints, and versioned migrations. The entity/schema phase produces a design suitable for this stack.
- **Identity and wallets:** Turnkey for signup, authentication, and embedded wallet management. Immortalz retains stable application user IDs and controls its own roles and permissions.
- **Blockchain:** Solana, with Devnet for development and Mainnet as the intended production network. Production issuer/signing, RPC hosting, fee funding, and achievement/program representation are specified in Phase 19; ordinary tournament actions remain off-chain.
- Application database access belongs to the NestJS backend. Public and protected frontend surfaces obtain application data through the backend's authorised APIs.
- Keep the NestJS Drizzle schema at `apps/api/lib/db/schema.ts`, its database helpers and migration runner in `apps/api/lib/db/`, the CLI configuration at `apps/api/drizzle.config.ts`, and versioned SQL/metadata in `apps/api/lib/db/migrations/`. Compiled deployments must include the migration assets and resolve them relative to the database module.
- The broadcast/email planning baseline and remaining infrastructure validation are recorded in section 27 and `docs/TOURNAMENT_OPERATIONS.md`; choosing a provider does not complete its integration.

## 4. Actors, roles, and permissions

Roles may overlap for one account, but every permission must be scoped to its applicable team, tournament, organisation, or platform function. Turnkey authentication establishes account access; Immortalz controls application roles and resource permissions.

### 4.1 Public viewer

- Browse published competitions, schedules, permitted team/player information, standings, and achievements.
- Open a public match link and watch the available stream without signing in or connecting a wallet.
- Cannot access administrative actions, unpublished scores, private room credentials, stream publishing credentials, or private user information.

### 4.2 Player

- Manage their account, game profiles, preferences, and personal competitive history.
- Create or join game-specific teams, respond to invitations, request membership, and leave within competition restrictions.
- View eligibility requirements, progress, registrations, matches, and notifications.
- Raise a dispute or support request through the permitted workflow; cannot submit an official match result.

### 4.3 Team owner

- Invite, accept, reject, and remove members subject to roster rules.
- Manage the team profile and roster, and view activity and eligibility.
- Apply for tournaments, manage application information, and withdraw within the applicable rules.
- Create community tournaments under the same creator policy available to eligible users.
- Transfer ownership through a controlled process once its detailed policy is defined.

### 4.4 Community tournament creator / organiser

- An eligible authenticated user may create a community tournament; team ownership is not a universal prerequisite.
- Configure permitted games, formats, rules, registration windows, capacity, and eligibility.
- Review applications, manage accepted participants, and operate permitted competition tools.
- Assign tournament staff within granted permissions. Community staff receive no global Immortalz administration rights.
- Publish that tournament's verified standings and permitted community achievements.
- Cannot publish official Immortalz championship titles or alter official seasonal standings.

### 4.5 Approved game organisation

- Manage its organisation profile and authorised staff.
- Create and run tournaments only for its authorised games and permitted competition rules.
- Review registrations, schedule matches, manage scoped staff, and publish permitted standings and achievements.
- Cannot access other organisations' competitions or unrestricted platform administration.

### 4.6 Tournament administrator

- Operate an assigned tournament's applications, draws, participant placements, schedule, staff assignments, results, and disputes according to granted capabilities.
- Official tournaments use Immortalz-authorised staff. Community and game-organised events use explicitly authorised tournament staff under platform policy.
- A tournament role does not grant authority over another tournament.

### 4.7 Spectator / broadcaster and result auditor

- A spectator/broadcaster is an authorised administrative staff member assigned to a match.
- Access the match's operational instructions, observe an authorised game view, and publish its broadcast.
- A result auditor records observed scores/placements and supporting notes through the dashboard.
- Broadcasting, score editing, and result finalisation are separate capabilities. One staff member may hold several capabilities if explicitly permitted.
- Neither holding a stream publishing credential nor having a public watch link grants score-editing permissions.

### 4.8 Immortalz platform administrator

- Manage games, users, teams, capacities, eligibility policies, suspensions, inactivity, and approved organisations.
- Create official seasons and tournaments, manage staff access, and intervene in disputes.
- Monitor streams, competition operations, achievements, publication failures, and audit records.
- Suspend abusive tournaments or streams and record the reason.

Competition policies must address conflicts of interest, including staff participating in a match they would otherwise audit or finalise. An independent authorised reviewer must be assignable.

Organisation access follows a pending -> approved -> suspended/restored lifecycle. Platform managers assign an existing verified owner and explicitly authorise each active title. Approved owners manage their organisation name and delegate scoped capabilities; organisation membership alone grants no operational capability. Suspension or title revocation immediately denies publisher competition operations. `/admin/governance` manages organisations, scoped staff, match roles and recovery reviews; `/organiser` presents only the caller's authorised organisations and tournaments.

Resource grants are exact, with no wildcard or scope inheritance. Team owners manage their own team; community creators manage their own event; official tournament ownership supplies no implicit staff authority. Platform staff management can provision resource roles but does not itself permit broadcasting, score entry, result verification or achievement issuance. Match assignments distinguish host, spectator, broadcaster, auditor, verifier and dispute reviewer. Auditors/verifiers/dispute reviewers cannot review their current team or historical match roster. Verification requires a different staff member from the auditor and every recorded score author. These checks must run again at each protected operation, including after roster or grant changes. Later broadcast, result and achievement features must use these boundaries rather than treating role assignment as implementation of those workflows.


## 5. Signup, authentication, and wallets with Turnkey

### 5.1 Onboarding

1. A user starts signup using the configured Turnkey authentication method.
2. The platform establishes or links one stable Immortalz user identity to the appropriate Turnkey identity references.
3. An embedded wallet is provisioned and associated with the Immortalz account.
4. The user completes their platform profile and selects relevant configured game/title labels where applicable.
5. The dashboard shows onboarding completion and any remaining game-specific steps.

Users must not need to install a separate wallet, manually generate a seed phrase, or connect an external wallet to use the core platform.

The selected methods are encrypted email OTP and passkeys, with custom Immortalz signup, sign-in, recovery and account components. New users verify their email before a stable application identity and embedded Solana wallet are established. A passkey is explicitly enrolled on the same account. Turnkey SDKs supply cryptography and transport, never the visible authentication interface. Native browser/OS passkey security prompts remain part of WebAuthn.

The implementation uses a non-extractable client session key, server-verified Turnkey tokens and revocable application sessions held in HttpOnly cookies. Hosted sessions expire after 15 minutes. The local and LAN test launchers keep the player signed in until logout or revocation, subject to browser cookie retention. Privileged operations additionally require a user-verified, session-bound passkey proof, valid for at most five minutes. Staff provisioning snapshots the trusted registered credential IDs/key hashes; email-only access and newly enrolled provider passkeys cannot silently replace privileged credential trust. Privileged recovery creates a 24-hour review bound to the recovering browser key and an immutable credential snapshot, returns no session while held, requires two distinct current platform managers to independently verify identity, and consumes approval once. A rejected/expired review or a revoked reviewer cannot authorise recovery. After the original OTP expires, approval can be consumed using a fresh verified email code from the same browser key. Provider policies, actual key representation and these flows still require the deferred live Turnkey rehearsal. Email recovery preserves the same player/wallet references and revokes prior sessions. Privileged authentication/recovery must meet the stronger staff policies before administrative access is enabled. `docs/AUTHENTICATION.md` records the SDK contracts, provider policy setup, provisioning reconciliation and verification boundary. The user will supply development Turnkey credentials later; local fixture checks do not establish live provider readiness.

### 5.2 Required safeguards and failure behaviour

- Use Turnkey's key-management infrastructure. Immortalz must not store users' plaintext private keys or seed phrases in its database, application logs, or analytics.
- Validate authenticated identity on the server and enforce Immortalz permissions on every protected operation.
- Define session expiry, logout, recovery, and stronger authentication for privileged or sensitive actions.
- Provisioning retries must not create duplicate Immortalz users or unintentionally duplicate a user's intended wallet.
- Track incomplete/failed provisioning and provide a recoverable path. A wallet failure must not silently present onboarding as fully complete or erase an already-created profile.
- Adding another permitted login method must have an explicit linking process that preserves the existing identity and history.
- Administrative application access must not imply unrestricted signing authority over player wallets.
- Ordinary team, registration, match, and viewing actions must not require wallet signatures or transaction fees.

## 6. Game labels and player profiles

Game records are organiser-managed catalogue metadata. Administrators configure title labels and default roster sizes, match lineup sizes, substitutes, active-member requirements, and permitted tournament formats. Tournament rules determine the applicable settings; the platform does not discover capabilities from a game service.

Each player's game profile must include:

- Stable platform reference to the game and player.
- Optional manually entered in-game handle/username and any staff confirmation status; no game login or external account connection.
- Applicable team membership.
- Participation and verified match history.
- Game-specific eligibility progress and suspensions.
- Achievements and historical placements.

Progress in one configured game category must not automatically satisfy another category's requirements. Match history, activity, and achievements come from Immortalz tournament records and staff-verified results. Staff confirmation, where required, is an internal review; no external identity, rank, or statistics lookup is part of this build.

Catalogue records start as drafts and become selectable only after explicit publication. Publication accepts the launch formats `single_elimination` and `placement_heats`, validates whole-number roster/lineup/active-member defaults, and requires maximum roster to equal lineup size plus substitute allowance. Configuration supports rosters of 1-100 and optional active registry capacity of 1-100,000 teams. These catalogue defaults do not rewrite existing tournament rule or locked-roster versions. Archival removes a title from new selection and review while preserving its IDs, existing profiles and competitive history. Announced/live tournaments block archival until completed or cancelled, preserving their staff operations.

Title management requires explicit platform `titles:manage` and platform access, with a recent trusted passkey proof. Manual handle review requires explicit platform `profiles:confirm`, or approved organisation ownership/scoped `profiles:confirm` for an authorised title. Staff cannot confirm their own handle. Every handle change clears the current confirmation, creates a versioned event and requires a new review. Staff confirm or request a correction with a reason against the exact submitted version; concurrent or stale edits/reviews must not confirm a different handle. A rejected handle can be resubmitted, including after correction/review of the same text. Staff decisions and prior handles remain in the player's private history.

Player profile context is private to its signed-in owner. Show title-specific current/past membership, locked-roster tournament entries, actual match-lineup participation with verified results, published final placements, attributable achievements/issuers, applicable active suspensions and recorded eligibility checks. New teammates do not inherit earlier player participation or awards through their present membership. Team activity is limited to the player's membership dates; private operational notes, audit media, scoring drafts and issuer secrets are excluded. Category labels preserve official/community/publisher distinctions. Profile preparation shows account/handle/confirmation completion and measured verified matches; full policy evaluation and tournament operation producers are delivered in their later phases. All history comes from platform records, with pagination, rather than external game services.


## 7. Teams, membership, and identity

### 7.1 Creation and discovery

- Players create their own teams for a selected game. Immortalz does not automatically assign players to teams.
- The creator becomes the owner.
- Team naming must enforce a documented uniqueness and normalisation policy; every team also has a permanent unique ID independent of its name.
- Team creation checks the selected game's available active registry capacity and creator eligibility.
- Players can search permitted team profiles and request membership.

### 7.2 Membership operations

- Owners invite players and accept/reject join requests.
- Players accept/reject invitations and may leave when competition rules permit.
- Owners manage removals and the active roster within game and competition limits.
- Duplicate or conflicting membership actions must not exceed capacity or bypass membership rules.
- Membership remains scoped to the configured game category. A player may belong to different teams for different title labels without connecting any game accounts.
- The agreed launch policy allows one active team membership per player within the same game/title; different titles remain independent.
- Competition registrations must preserve the applicable roster snapshot and substitution/lock rules.
- Ownership transfer, owner departure, substitutions, and roster changes during an accepted registration must have controlled rules.

Each team has one private member chat at launch. Active roster membership grants access automatically. Each membership period can see only messages sent during that period. Leaving or removal revokes access immediately, including on an open client. Renaming the team or transferring ownership preserves the conversation. Members can send text, browse earlier messages, see unread activity, retry sends without duplicates, and report a message. The current owner can hide a message. Verified staff with platform audit access can inspect reported messages, including hidden ones.

Invitation offers expire after 168 hours by default, configurable per title from 1 to 720 hours. Ownership offers expire after 24 hours by default, configurable from 1 to 168 hours. These are operational starting settings. Ownership acceptance requires a current team member and a recent sign-in or trusted staff proof; a proposal alone does not transfer control. Owners must transfer before leaving.

Team names are trimmed, whitespace-collapsed and compared case-insensitively within a title. Prior names remain reserved to their stable team identity after renaming. Membership departures are dated records, not deletions. A published draw or locked accepted roster prevents ordinary roster edits; a permitted emergency substitution requires scoped staff approval, a fresh eligibility check and a new roster revision. Played lineups remain unchanged.

### 7.3 Permanent team history

Preserve previous members and membership dates, seasons entered, tournament participation, results, placements, championships, and achievements. Renaming, inactivity, withdrawal, or elimination must not erase that history.

## 8. Active team capacity and inactivity

### 8.1 Separate capacity controls

- **Active registry capacity:** Maximum number of teams occupying active slots for a game.
- **Tournament capacity:** Maximum number of accepted participants in one competition. Official seasonal capacity is set independently for each game and season.

Creating a team does not reserve a championship slot. Applications also do not reserve a participant slot until accepted under section 11.

### 8.2 Inactivity management

Administrators configure inactivity indicators, thresholds, warning periods, and reactivation requirements. Indicators may include no competitions, no recorded matches, no meaningful roster activity, unacknowledged registration opportunities, or repeated inactive seasons.

The required process is:

1. Detect a team meeting the inactivity policy.
2. Mark it at risk and notify the owner with a reason and response deadline.
3. Allow the configured opportunity to restore qualifying activity.
4. If inactivity persists, mark the team inactive and release its active registry slot.
5. Preserve its identity and all historical records.
6. Allow a controlled reactivation request, subject to available registry capacity and current requirements.

Teams with ongoing accepted competition obligations must not be automatically removed in a way that corrupts those competitions. The inactivity policy must define protected states and staff intervention.

## 9. Eligibility and player progression

Eligibility is configurable per game and tournament/season. Supported requirements must include, where applicable:

- Minimum account age.
- Completed profile and confirmed game identity.
- Minimum verified matches and participation/activity points.
- Qualifier outcomes and competitive participation recorded and verified within Immortalz; external ranks/statistics are not imported requirements.
- Complete roster and minimum eligible active members.
- Qualifying-event participation or qualification.
- No applicable active suspension.

The dashboard must show completed requirements, current progress, outstanding requirements, team readiness, and application/registration status. Failed checks must return specific reasons.

Eligibility must be measurable and must not depend on gambling, staking, or payment. The product must provide an accessible path for new players to earn the initial verified participation required for later championships.

Check eligibility at application and approval. Recheck at roster lock or competition start according to published rules. Define what happens if an accepted team subsequently loses eligibility; do not silently remove it without a recorded decision and notification.

The competition must preserve which version of the eligibility policy was applied. Changing a game's defaults must not silently rewrite the rules for an existing tournament.

Published eligibility policies are immutable revisions with explicit preparation or championship modes. Preparation policies cannot demand previous account age, matches, activity points or qualifier outcomes. They may require profile completion and manual handle review. Championship policies can require verified activity within selected official/community/publisher categories. Participation points are the count of actual verified played matches multiplied by the policy's points-per-match setting; score/placement points and roster edits do not create activity credit. Active-member requirements use a configurable recent-match window for championship policies; preparation counts eligible current members.

Player results use recorded match lineups. Qualifier evidence uses verified participation or published qualification standings backed by verified results. A new member does not inherit another player's qualification. Requirements reject unsupported imported rank, payment or staking fields. The dashboard may preview prior preparation policies, while operational checkpoints always use the rule/policy frozen for the application or entry; new applications use the latest published competition rules.

Loss of readiness on an accepted entry creates a recorded review case and blocks permission to progress without silently releasing its slot. Restoring requirements does not silently close the case: scoped staff must recheck and record a resolution, or the entry must first be explicitly released through admissions. Profile/membership changes expire prior evaluations. Durable activity-change hooks recheck affected entries idempotently when verified facts change. Tournament admission, draw/start and result workflows in subsequent phases must invoke these transaction guards and hooks; standalone preflight checks do not themselves admit teams, lock draws or start matches.

## 10. Tournament ownership and creation

All categories use shared competition infrastructure while preserving distinct ownership, authority, and records.

### 10.1 Official Immortalz

Created and controlled by Immortalz staff. Includes official game-specific seasonal championships. These determine the applicable official seasonal standings and official championship achievements.

### 10.2 Community-organised

Created by eligible users, including team owners. A creator may associate an event with their team where permitted. These events have their own rules, participants, staff, standings, and attributed achievements. Their results must not automatically contribute to official seasonal rankings.

### 10.3 Game-organised

Created by approved developers, publishers, or authorised gaming organisations for their permitted games. Organisation accounts and staff permissions remain restricted to that scope.

### 10.4 Required tournament configuration

- Stable unique ID, public name, description, game, category, and owner/organisation.
- Season association where applicable; independent community events do not require an official season.
- Competition format, stages, scoring, qualification, elimination, tie-breakers, byes, and disqualification rules.
- Participant capacity, roster requirements, and eligibility policy.
- Registration opening/closing times, review period, waiting-list policy, and roster/draw lock dates.
- Planned competition dates, scheduling constraints, no-show/rescheduling rules, and assigned staff.
- Spectator/broadcast requirements and public visibility settings.
- Result-review, publication, dispute, and correction rules.
- Achievement issuer and permitted achievement types.

Published pages must clearly display the tournament category, organiser, game, dates, admission rules, and applicable competition rules.

Planning lifecycle: draft, published/announced, registration open, registration closed/review, participants locked, scheduled, in progress, completed, and archived; cancellation is an explicit alternative. Exact state-machine transitions will be specified during entity design. Status must never override date, permission, or integrity checks.

## 11. Applications, approval, deadlines, and waiting lists

### 11.1 Team application workflow

1. An owner selects a tournament and reviews its published requirements and application window.
2. The platform validates the team, actor permissions, eligibility, game, and applicable roster.
3. An application is submitted with a stable timestamp and the required information.
4. The application enters a submitted/under-review state; it is not yet an accepted participant.
5. An authorised tournament organiser reviews eligible applications against the published admission criteria and capacity.
6. The organiser accepts, rejects with a reason, or places the team on the waiting list.
7. The team receives the outcome and, if accepted, its registration/participant confirmation.

Manual approval is required in the initial operating model. Do not silently implement automatic admission on eligibility completion, first application, or draw generation.

### 11.2 Window and capacity rules

- Store authoritative timestamps consistently and show localised times with the relevant timezone visible.
- Planning default: an application is timely at or after opening and strictly before closing, using server time. Confirm this boundary in the detailed rules.
- New applications outside the window are blocked with a clear reason.
- Previously submitted timely applications may be reviewed after closing and before participant lock.
- Any late-entry override requires an explicit permitted administrative action, a reason, and an audit record. It must not silently change the original submission timestamp.
- Accepted participants count against capacity. Pending applications and waiting-list entries do not consume accepted slots.
- Concurrent approvals and promotions must never overbook the final available slot.
- Prevent duplicate active applications/accepted entries for the same team and tournament.
- If capacity is reached, accept only waiting-list applications where enabled and while the window remains open; otherwise close entry and explain why.
- Admins may explicitly close registration early. Capacity/deadline changes after publication must be recorded and communicated to affected teams.
- Lowering capacity below existing accepted participants must be blocked or handled through an explicit resolution process; no silent removals.

### 11.3 Waiting-list promotion and withdrawals

- Publish an ordering/selection policy and any response deadline for promotion offers.
- A withdrawn, rejected, or revoked acceptance releases a slot according to competition state and rules.
- An eligible waiting-list team may receive a replacement offer before competition start and applicable locks.
- Recheck eligibility and roster before accepting a replacement; promotion requires the same authorised approval/capacity safeguards.
- Record expired or declined offers and notify the next eligible team under the configured policy.
- After competition start, withdrawals follow the published competition rules rather than automatic waiting-list replacement.

## 12. Official seasons and competition lifecycle

Each game has independent official seasons with a season ID/name, registration dates, team capacity, eligibility, format, scoring, schedule, qualification rules, and final standings.

Required journey:

1. Announce the season and publish rules.
2. Allow preparation and eligibility progression.
3. Open team applications.
4. Review applications, approve participants, and manage the waiting list.
5. Close registration, resolve pending applications, and lock the participant list/rosters as configured.
6. Prepare, review, and publish draws, heats/brackets, and the initial schedule.
7. Run qualification and progression stages using verified results.
8. Run the final and declare verified placements/champion.
9. Preserve final standings and publish authorised achievements.
10. Close/archive the season while retaining its records.

A new season starts with a fresh competition table. Previous seasons remain accessible and are not overwritten.

## 13. Draws, placements, scheduling, and rebalancing

The system must support both staff-operated draw tools and repeatable generation according to the selected tournament format. It pairs teams into Immortalz match slots only; it does not create lobbies, queue players, or control matchmaking inside a game.

### 13.1 Initial placement

- Use accepted participants only.
- Configure seeding/grouping policy, teams per heat or match, stage count, advancement count, and final-stage capacity.
- Support permitted random, seeded, or manual placement. Record the method and sufficient inputs to explain the draw.
- Generate a reviewable draft; authorised staff may adjust it before publication/lock.
- Detect duplicate assignment, missing participants, invalid group sizes, and unsupported format configurations.
- Handle uneven numbers through published bye or grouping rules. Do not invent a sporting outcome to fill an empty slot.
- Preserve a versioned published draw and notify affected teams when it changes.

### 13.2 Match scheduling

- Assign times, applicable stages/heats, participants or future qualification slots, room hosts, spectators/broadcasters, and result staff.
- Prevent or explicitly resolve conflicting team/player obligations, staff assignments, and stream-production resources.
- Respect configured preparation time, game duration estimates, and rescheduling/no-show policies.
- Show a team's next match, expected attendance, and relevant operational details privately.
- Match draw positions can reference future winners/qualifiers without pretending those teams are already verified.

### 13.3 Controlled changes and rebalancing

- Before competition start/lock, staff may rebalance heats, reseed, replace an approved withdrawal, or revise schedule within published rules.
- Show which matches, participants, and schedules will change before applying a revision.
- Changes must preserve prior versions, responsible actor, timestamp, reason, and notifications.
- Do not automatically redraw completed or in-progress matches.
- Once a stage is underway, placement changes and result corrections require a controlled review of downstream consequences. Pause affected progression where needed.
- Recalculating standings must use verified result revisions and the recorded rules; it must not erase historical outcomes or duplicate advancement.
- Simultaneous administrative edits must detect stale versions rather than overwrite another staff member's changes silently.

## 14. Tournament pairing and progression engine

### 14.1 Configurable tournament formats

- Use reusable tournament-format rules rather than dedicated adapters for named games.
- Pair approved teams into head-to-head matches or configured multi-team heats according to the selected format.
- Support configurable seeding/manual draws, stage sizes, matches per stage, qualification counts, points, tie-breakers, byes, final capacity, and disqualification rules.
- Let organisers define roster and score/placement fields appropriate to the event without importing game state.
- Preserve each tournament's rules and standings independently, even when multiple tournaments use the same game label.

### 14.2 Manual gameplay and observation

- Staff and players arrange and play the match outside Immortalz. If the event needs a room, invitation, or external access instruction, staff provide it manually.
- Before running an event, organisers establish how assigned staff will watch the gameplay and identify its outcome reliably using their normal external tools.
- The platform receives the staff's screen-shared gameplay feed through the broadcast pipeline and receives scores through the admin dashboard.
- If staff cannot observe a result reliably, put the match under review and apply the event's published remedy. Do not invent an outcome or require a game API as a fallback.

### 14.3 Connection boundary

No game API/SDK, game login, private-room automation, player-stat synchronisation, game-native spectator integration, or result scraping is included. The broadcast service transports an approved staff-provided screen feed; it does not connect Immortalz to game servers. Turnkey authentication/wallets, Immortalz's own APIs, and broadcast infrastructure remain in scope.

## 15. Match operations and lifecycle

Every match must have:

- Stable unique match ID and its competition/game references.
- Stage/round/heat or bracket position, as applicable.
- Participating teams and applicable roster/lineup references.
- Schedule, timezone presentation, and actual start/end where recorded.
- Assigned game host, spectator/broadcaster, and result staff.
- Private room information where applicable.
- Match status, staff attendance/audit notes, result revision and verification status.
- Public match page and associated stream sessions.

Required match states include scheduled, awaiting attendance, in progress, awaiting results, under review, completed, disputed, and cancelled. Exact transitions must enforce prerequisites. In particular, completing a broadcast does not complete a match, and a match cannot become officially completed solely because draft scores were saved.

Staff must be able to check attendance, record no-shows/forfeits, reschedule under policy, cancel with a reason, and communicate changes. Forfeits, disqualifications, and cancelled matches need explicit scoring/progression rules.

## 16. Spectator operations and screen-share broadcasting

### 16.1 Broadcast operating model

Each played competitive match is intended to be observed/audited by assigned authorised staff and must be capable of a match-linked live broadcast. The initial capture source is an administrative spectator's approved game view shared from their screen.

The operational flow is:

1. Staff assign a spectator/broadcaster and a result auditor to the match; one person may perform both if permitted.
2. Staff and participants arrange the gameplay outside Immortalz; any required room/invite details are supplied manually.
3. The broadcaster opens the authorised gameplay view in their external game/client or approved viewing tool. Immortalz does not connect to a game-native spectator API.
4. Through the administrative broadcast controls, the broadcaster selects the approved capture source and grants the required device/browser permission.
5. The broadcast is sent through the chosen streaming transport/service and associated with that match.
6. Staff check playback readiness and publish the live state for public viewers.
7. The broadcaster starts/stops the stream and can recover from interruptions without changing the match ID.
8. The auditor records the observed outcome and submits it for authorised verification.

Capture behaviour and available audio depend on the selected runtime, device, and game. They must be tested rather than assumed. No direct viewer access to an administrator's desktop or game account is provided.

### 16.2 Stream delivery requirements

- Implement a real capture/ingest/delivery/playback path suitable for public viewers. Storing a meeting link or a staff screen-share invitation is not a complete public broadcast solution.
- Separate the stable public match page from private publishing/ingest credentials.
- Only assigned/authorised staff can start, replace, or end a broadcast.
- Viewers receive read-only playback access without wallet or account requirements.
- Support ready, live, interrupted, ended, unavailable, and cancelled broadcast presentation independently of match state.
- Permit reconnects or replacement stream sessions for the same match while preserving the shareable URL.
- Support simultaneous matches according to a declared operating capacity and available staff/stream resources.
- Allow immediate administrative takedown of an unsafe or incorrect feed.
- Never expose room passwords, admin tools, secrets, or private dashboards through public page data. The capture workflow must minimise accidental sharing of those details.
- Allow a configurable broadcast delay where required by competitive-integrity policy; choose the actual delay and technical capability during design.
- A stream failure must not create, approve, erase, or change a result. Staff must record any operational impact and follow the event's interruption/rescheduling policy.

The planning baseline is LiveKit Cloud browser screen sharing with subscribe-only public playback, two simultaneous matches and 100 viewers per match, desktop Chrome/Edge broadcasters, no launch recording, and no enforced launch delay. These are sizing targets, not measured capacity; verify provider quotas/cost, source/audio behaviour, reconnects, and actual playback in Phase 16. Events requiring enforced delay remain unavailable until a suitable delayed pipeline is implemented. Turnkey supplies authentication/wallet infrastructure; a separate broadcast pipeline is required.

## 17. Public competition and match watch pages

Every match has a stable, shareable public URL backed by its unique match ID. A planning route such as `/matches/{matchId}` is illustrative, not a final routing contract.

A public match page must show:

- Match identity, game, tournament name, organiser category, and applicable stage.
- Public participants, scheduled time with timezone, and current match status.
- Its available live player and the correct offline/interrupted/ended state.
- Published verified result and qualification outcome once available.
- A link to the public competition context and permitted standings.

The URL must remain useful before, during, and after the match. Before live playback it shows the schedule; during a broadcast it plays the match; afterwards it shows the final published result. Show a replay only if one was actually recorded and retained under the selected policy.

Competition pages must expose the public schedule and entry points to individual match pages. Stream restarts must not require viewers to obtain a new match link. Public APIs/pages must exclude private room details, unpublished audit notes, draft score revisions, private user data, and stream publishing credentials. A match ID is an identifier, not an authorisation credential.

## 18. Result publication, staff audit and verification

For connected fixtures, the authenticated game event is the authoritative result. Hiosis checks the two fixture slots, active match, published rules and consistency of the scores and outcome. Retries return the original acknowledgement. Conflicting submissions cannot replace a published result. The signed event reports a winner slot or a draw, with optional numeric scores and game-defined detail; game rules stay on the game host. A draw requires a replay. The Riftfall demo host computes ring-outs on its local game server, accepts player controls from the browser and reports remaining lives as scores. The staff workflow below applies to other fixtures.

### 18.1 Authoritative result workflow

1. The assigned auditor observes the match through a supported authorised view.
2. Staff open the match's result editor in the administrative dashboard.
3. The auditor enters the game-specific scores, placements, match outcome, and relevant incident notes.
4. The system validates required values, participating teams, unique placements, and the configured scoring rules.
5. Staff save a draft result. Drafts do not affect official standings or progression.
6. A permitted verifier reviews and finalises the result. Whether an independent second reviewer is mandatory is a configurable competition policy.
7. The verified result updates the competition's standings and qualifying/eliminated states exactly once.
8. Public pages and affected teams receive the approved outcome.

An auditor must not finalise an outcome they could not reliably establish. Missing observation or conflicting evidence puts the match under review for an authorised ruling, replay, cancellation, or other published remedy.

### 18.2 Audit material

- Record the auditor/verifier identities, timestamps, revisions, reasons, and result basis.
- Staff may attach permitted screenshots, recordings, replay references, or written observations when available.
- A saved public stream is not assumed; retention policy determines whether recording exists.
- Player screenshots and opponent confirmation are not required or authoritative inputs in this launch workflow.
- Historical evidence access and retention must respect privacy and role restrictions.

### 18.3 Disputes and corrections

- Teams can challenge a published result within the permitted appeal window and provide a reason through a separate dispute process.
- Staff can open a review for errors, suspected rule violations, or conflicting observations.
- Assign a permitted reviewer; record decisions, reasons, and relevant material.
- Corrections create a new result revision and preserve the original, rather than silently replacing it.
- Before applying a correction, identify affected standings, qualification, scheduled downstream matches, and achievements.
- Require an explicit resolution for already-started downstream matches; do not automatically rewrite their participants.
- Communicate the resolution and any schedule/progression changes to affected teams.

## 19. Scoring, qualification, elimination, and leaderboards

Only verified outcomes affect official competition calculations. Scoring and progression must be deterministic under the published rules and recorded revisions.

Teams must have clearly distinguished competition states:

- **Pending:** Required results or review are incomplete.
- **Qualified:** Meets the published conditions to advance.
- **Eliminated:** Does not advance from that stage/season.
- **Disqualified:** Removed following an authorised rule-violation decision.
- **Withdrawn:** Voluntarily leaves under the competition rules.

For heat-based formats, aggregate verified placements and points, apply tie-breakers, identify the configured qualifiers, and create the next-stage assignments. Prevent advancement while required results remain unverified unless an explicit published rule permits it.

Leaderboards must support team position, matches played, applicable wins/losses, points, qualification state, and final placement. Do not force win/loss fields onto formats where they do not describe the result.

Maintain separate game rankings and separate competition standings. Official season tables must not automatically absorb community or publisher results. Preserve final standings, relevant rules, result versions, and membership context at season closure.

## 20. Achievements and on-chain publication

Achievements may recognise official championships, placements, qualification, verified community wins, and verified game-organised accomplishments. Player and team achievements must identify the recipient, game, competition/season, verified basis, issuer, and publication status.

- Official championship achievements can be issued only under Immortalz authority.
- Community and game-organised achievements must visibly retain their actual issuer/category.
- Keep detailed operational records off-chain: identities, rosters, configurations, results, evidence, disputes, and standings.
- Selected important milestones may be published on-chain as stable identifiers, references/hashes, placements, and issuer attribution.
- Ordinary matches do not require individual blockchain transactions.
- Track pending, published, failed, and corrected/revoked publication states as applicable.
- Retry failed publication without creating duplicate awards/transactions unintentionally.
- Preserve achievement accessibility when teams become inactive.
- A later overturned result must have an explicit achievement correction/revocation policy that accounts for immutable on-chain records.
- The platform must distinguish issuer authority from player wallet access. Award issuance must not require unrestricted signing authority over recipients' wallets.

Solana is the chosen chain, with Devnet for development and Mainnet intended for production. Production RPC, issuer signing configuration, fee sponsorship, award representation, and any Solana program design remain Phase 19 decisions. A broadcast ending must never independently trigger a championship award.

## 21. Dashboard requirements

### 21.1 Player dashboard

Show onboarding/wallet status, game profiles, invitations, membership requests, team membership, eligibility progress, tournament/application status, upcoming matches, results, achievements, and relevant notifications.

### 21.2 Team owner dashboard

Manage team profile, invitations, join requests, roster, activity, eligibility, applications/withdrawals, registration outcomes, schedules, disputes, and history. Link to the owner's permitted tournament-creation tools.

### 21.3 Tournament organiser dashboard

Create/configure events; review applications and waiting lists; approve within capacity; lock rosters/participants; generate/edit/publish draws; schedule and rebalance permitted matches; assign hosts/auditors/broadcasters; manage results/disputes; and publish standings and permitted achievements.

### 21.4 Spectator and match operations dashboard

Show assigned matches, private operational details, game-host instructions, capture/broadcast controls, stream health, public watch link, attendance controls, and staff result editing/review according to permissions. Support a match operations queue so staff can identify what is ready, live, interrupted, awaiting scores, or awaiting verification.

### 21.5 Game organisation dashboard

Manage organisation profile/staff and authorised game tournaments through restricted organiser tools.

### 21.6 Immortalz administration

The administration workspace lives at `/admin` inside the same Next.js application, with a distinct control-room interface. Signed-out users see a staff sign-in state; authenticated users without an explicit platform administration grant see an access-denied state. Every protected admin read/action is checked by NestJS, including direct page/API access. Resource-scoped organiser grants never imply platform administration. Separate capabilities govern staff visibility, audit visibility, score editing, broadcasting and verification.

Staff verify a registered Turnkey passkey before privileged access. A one-use, session-bound WebAuthn challenge must check the exact canonical origin, RP ID, signature, user presence/verification and credential counter. The resulting staff verification lasts at most five minutes and never outlives the underlying application session. Revoked grants, revoked/expired sessions and disabled accounts lose access. Administrative access does not expose provider credentials or confer wallet signing rights.

Manage platform games, users, teams, capacities, inactivity, suspensions, eligibility policies, official seasons, organisations, permission grants, tournament oversight, stream takedown, disputes, audit history, and achievement/publication monitoring.

Platform staff management requires explicit platform `staff:manage` authority and recent passkey verification. Grant recipients must be active verified accounts with registered passkeys; every change requires a reason and an atomic audit record. Managers cannot grant themselves authority. Serialised grant/revoke transactions must preserve at least one active linked administrator holding both platform access and staff management. Initial administration is provisioned through a controlled, audited, single-use operator command against an existing account; signup never grants staff access automatically.

## 22. Notifications

Notify affected users/staff about:

- Invitations, join requests, and membership/ownership changes.
- Eligibility progress, failures, and impending roster locks.
- Registration opening, approaching deadlines, submitted applications, decisions, and rejection reasons.
- Capacity reached, waiting-list placement, offers, expiry, and promotion.
- Draw publication, participant placement changes, assignments, and rescheduling.
- Upcoming matches, attendance requirements, and private room information for authorised recipients.
- Spectator/auditor assignments and broadcast interruptions requiring staff action.
- Result review requests, verified results, disputes, and corrections.
- Qualification, elimination, disqualification, withdrawal, and season completion.
- Achievement awards and relevant publication issues.
- Inactivity warnings, slot release, and reactivation decisions.

Notifications must be relevant to the recipient's game, team, tournament, or staff assignment. Respect preferences where appropriate and distinguish essential operational notices. Delivery failure must not change the underlying registration, result, or deadline; the dashboard remains a source of current status.

## 23. Recordkeeping and design constraints for the next phase

The entity/lifecycle design is recorded in `docs/DATABASE_DESIGN.md`, with executable PostgreSQL/Drizzle definitions in `apps/api/lib/db/schema.ts`. The constraints below remain requirements for application implementation; a schema alone does not complete the associated workflows.

- Give important business records stable unique IDs; do not join records by mutable display names.
- Preserve the distinction between a user, their Turnkey identity/wallet references, a game profile, and a scoped permission grant.
- Preserve the distinction between an application, a waiting-list position/offer, and an accepted competition entry.
- Represent official seasons and standalone tournaments without forcing every tournament into an official season.
- Preserve roster, rule, draw, result, and final-standing versions needed to explain historical outcomes.
- Preserve the distinction between the scheduled match, its room information, a stream session, an audit/result revision, and its public page.
- Preserve organisation, tournament category, issuer, and staff scope on actions and records.
- Record author, timestamp, reason, and relevant before/after context for consequential administrative changes.
- Make approvals, slot allocation, draw publication, result finalisation, advancement, and award publication safe against retries and concurrent changes.
- Retain competitive history when releasing active slots. Account/privacy requests must have a policy compatible with preserving appropriate competitive records.
- Define evidence and stream-recording retention explicitly; do not promise permanent media storage just because standings are permanent.

## 24. Reliability, access, and operational requirements

- Enforce permissions on the server for every protected operation; hiding a dashboard button is insufficient.
- Scope access consistently across teams, tournaments, organisations, games, results, broadcast publishing, and achievements.
- Separate public playback/read data from internal operational data and secrets.
- Validate game-specific configuration before publishing or generating a competition.
- Preserve state correctly during failed notifications, wallet provisioning, stream interruption, or on-chain publication.
- Use recoverable background processing for scheduled status changes, reminders, inactivity, recalculation where needed, and publication retries.
- Maintain backups and test restoration of competitive records; restoration must not duplicate external side effects.
- Provide staff visibility into failed jobs and operational problems with a controlled retry path.
- Define accessibility, supported browsers/devices, response-time targets, concurrent tournaments/matches, expected viewers, stream quality/latency, uptime, and recovery objectives before implementation sizing and release.
- Treat suspended/cancelled operations explicitly. A cancelled match or event must not display as normally completed or silently issue achievements.

## 25. Acceptance criteria

Readiness must be demonstrated using representative configured tournaments and supported formats, with manual gameplay arrangements and staff observation/broadcast paths. A fixed named-game launch list or game connection is not a prerequisite. The tests must demonstrate that pairing, auditing, progression, and public streaming work without any game API/SDK, imported statistics, or automatic result retrieval.

### 25.1 Identity and teams

1. A user signs up using the selected Turnkey flow and obtains one linked Immortalz identity and intended embedded wallet.
2. Interrupted provisioning can be retried without duplicate users or unintended wallets.
3. The player selects a game, creates a team, invites members, and handles join requests.
4. Team creation respects active registry capacity, while rosters respect the game's membership rules.
5. A player can maintain independent platform-recorded progress and team context across configured game labels without linking external game accounts.

### 25.2 Admission

6. An organiser publishes a tournament with category, eligibility, capacity, and registration dates.
7. Teams see unmet requirements and can apply only within the permitted window or a recorded authorised override.
8. Timely applications remain reviewable after the deadline.
9. Eligibility does not automatically accept an application. A permitted organiser approves it.
10. Simultaneous approvals cannot exceed capacity; duplicate entries are prevented.
11. A waiting-list offer/promotion handles withdrawal, expiry, eligibility recheck, approval, and notifications correctly.
12. An accepted team's roster/eligibility change is resolved under the published policy before play.

### 25.3 Draws and operations

13. Accepted teams are paired into valid match/heat/bracket slots and reviewable draws inside Immortalz without invoking in-game matchmaking or room creation.
14. Uneven team counts, byes, and tie-breakers follow the published format.
15. Staff publish schedules and assign hosts, spectators/broadcasters, and auditors without unresolved conflicts.
16. A permitted pre-start rebalance preserves the prior draw, updates affected assignments, and notifies teams.
17. In-progress/completed matches cannot be silently overwritten by a redraw.

### 25.4 Public viewing

18. Every match receives a unique public watch URL that works without login or a wallet.
19. An authorised admin spectator shares an approved capture source, and an independent public viewer can play that match's live broadcast.
20. Before/after/interrupted/cancelled stream states display correctly. Reconnection retains the match URL and does not alter scores.
21. Multiple matches can be streamed up to the agreed operating capacity without cross-linking feeds or exposing publishing credentials.
22. Public pages expose neither private room access nor unpublished administrative/result data.

### 25.5 Results and progression

23. Assigned staff observe gameplay outside Immortalz and enter/audit its scores or placements through the admin dashboard without player screenshots or automatic game-result retrieval.
24. Draft or invalid results do not change standings or progression.
25. An authorised verifier finalises a result; repeated requests do not duplicate points, advancement, or awards.
26. Verified rules distinguish pending, qualified, eliminated, disqualified, and withdrawn teams.
27. Qualified teams progress through subsequent rounds; a final champion and placements are verified.
28. A disputed/corrected result preserves its prior revision and handles downstream consequences explicitly.
29. No-shows, forfeits, rescheduling, cancellation, and missing audit observations follow the published policy.

### 25.6 Ownership, history, and resilience

30. An eligible user can create a community tournament; approved organisations can create events only for their authorised games.
31. Tournament staff cannot edit unrelated competitions; community results/awards cannot impersonate official season results/achievements.
32. Final standings, rosters/history, and issuer-attributed achievements remain accessible after season closure and team inactivity.
33. Inactivity warnings and slot release preserve history; reactivation respects current capacity.
34. Failed wallet, notification, broadcast, or achievement publication operations have visible recoverable states without corrupting competition records.
35. Selected achievements can be published on the chosen chain, with issuer attribution and duplicate-safe retry/correction behaviour, before claiming the on-chain milestone operational.
36. Two teammates can exchange private chat messages. A new or returning member cannot retrieve earlier messages, a removed member cannot read or post, and a reported message remains available for authorised review after it is hidden.

Passing the official-season journey alone does not prove the complete platform ready. Community/publisher permissions, public broadcasting, inactivity, and achievement operations also need their applicable acceptance checks.

## 26. Suggested implementation sequence

This is a dependency order, not permission to remove requirements or a committed delivery estimate.

1. **Confirm tournament operations:** Define the first event's team sizes, pairing/format, external gameplay arrangement, staff observation/capture process, score entry, and rules without requiring a game integration.
2. **Design entities and schema:** Translate this PRD into relationships, invariants, permission scope, state machines, constraints, and migration-ready schema.
3. **Build identity and teams:** Turnkey onboarding, game profiles, membership, roster rules, capacity, and history.
4. **Build tournaments and admission:** Ownership categories, configuration, eligibility, windows, applications, manual approval, and waiting lists.
5. **Build competition operations:** Draws, schedules, staff assignments, room handling, result editing, verification, and progression.
6. **Build public viewing alongside match operations:** Stable pages, capture/ingest/playback, credentials, interruptions, and declared operating capacity.
7. **Complete ecosystem operations:** Disputes, controlled corrections, inactivity/reactivation, organisation access, notifications, and historical reporting.
8. **Complete achievement publication:** Recipient/issuer identity, verified awards, on-chain references, retries, and corrections.
9. **Rehearse the full season:** Exercise successful and failure journeys across the supported tournament formats before admitting a production championship, including proof that no game connection is required.

## 27. Decisions to resolve before detailed implementation

The agreed Phase 1 policies and staff workflow are recorded in `docs/TOURNAMENT_OPERATIONS.md`. On 2026-11-16 the user accepted single-elimination head-to-head plus placement heats, tournament-configured roster/scoring/qualification rules, one active team per player/title, unique title-scoped team names, roster locks at draw publication, ownership acceptance, manual admission, ordered expiring waiting-list offers, no new entries after draw lock, moderated verified-account tournament creation, separate score/verification capabilities, independent official verification, and staff conflict-of-interest restrictions.

Provider/operating proposals and the remaining validation items below must be confirmed or explicitly deferred with an operational alternative. Proposed targets are not verified capabilities. The real staff observation/capture/audit rehearsal remains required before Phase 1 can be declared complete.

The user subsequently accepted the 24-hour waiting-list offer, 10-minute no-show grace, 30-minute dispute window, recorded random draw/tiebreak policy, 60-day inactivity plus 14-day warning, history/anonymisation and 30-day audit-media policy, two-person privileged recovery/suspension appeals, WCAG 2.2 AA, daily encrypted backups, four-hour recovery, 24-hour data-loss objective, and 99.5% monthly availability starting defaults. These values remain configurable and must be versioned when changed. Solana replaces the initial chain proposal. Full operational details and explicit later-phase deferrals are in `docs/TOURNAMENT_OPERATIONS.md`.

- Launch game/title labels, organiser-defined team/lineup sizes, permitted tournament formats, and manually supplied gameplay instructions.
- How staff will watch externally played matches, identify outcomes, capture the approved view, and handle unavailable observation without connecting the platform to a game.
- Turnkey project credentials, live verification of the selected encrypted-email/passkey/session/recovery and Solana provisioning flows, and privileged account step-up/recovery approval safeguards. The selected custom UI and implementation strategy are recorded in section 5 and docs/AUTHENTICATION.md.
- Detailed substitution exceptions and jurisdiction-specific privacy/retention review before release; the accepted naming/membership/ownership/lock, appeal, and media-retention defaults above already apply.
- Who qualifies to create/publish community tournaments; moderation and tournament staffing requirements.
- Admission selection/order policy, registration boundary confirmation, review/lock timings, waitlist offer deadlines, and late-entry authority.
- Eligibility values based on platform records, accessible preparation events, any manual handle confirmation, and suspension scope.
- Seeding/randomness policy, scoring, byes, tie-breakers, stage lock rules, no-shows, reschedules, and downstream correction policy.
- Staff capability assignment, independent-review/conflict-of-interest requirements, and dispute deadlines/escalation.
- Broadcast provider/transport, browser or capture environment, audio, viewer/match concurrency, latency/delay, recording/replay, retention, and cost targets.
- Behaviour when the stream fails but staff can still audit gameplay, or observation itself becomes unavailable.
- Notification delivery channels and essential-notice policy.
- Achievement chain, issuer signing model, gas funding, award representation, and correction/revocation approach.
- Operational performance, accessibility, device/browser support, uptime, backups, and recovery targets.

## 28. Reference material

- Original supplied specification: *Immortalz Gaming — Consolidated Specification, version 4.0*, all 20 sections, provided in this conversation on 2026-11-14.
- Product updates: Turnkey onboarding/wallets, user-created tournaments, manually approved timed applications, staff-managed draws/results, spectator screen sharing, and public match links, supplied on 2026-11-15.
- Scope clarification supplied on 2026-11-15: independent tournament creation and team pairing, externally observed gameplay, staff-entered results, and streamed screen feeds; no fixed-title requirement or connection to any game.
- Technology selection supplied on 2026-11-16: Next.js frontend, NestJS backend, and Drizzle ORM with PostgreSQL. This records the implementation direction, not a completed integration.
- Phase 1 policy acceptance supplied on 2026-11-16: launch format, roster/membership/naming/ownership, manual admission/waiting lists, staff permissions, and independent verification defaults; technical/provider choices requested as proposals. See `docs/TOURNAMENT_OPERATIONS.md` for their decision status and the outstanding real rehearsal.
- Follow-up supplied on 2026-11-16: Solana chain requirement and acceptance of the numeric/privacy/operating starting defaults. Service recommendations carry forward with Solana replacing the original chain proposal.
- [Turnkey official documentation](https://docs.turnkey.com/welcome): vendor capabilities and integration entry point, reviewed 2026-11-15. Product selections in this PRD are requirements; detailed implementation must verify the chosen integration against the current official documentation.

**Design deliverables:** `docs/DATABASE_DESIGN.md` and `apps/api/lib/db/schema.ts` describe and implement the entity relationships and SQL constraints. Subsequent application phases must implement the documented capacity transactions, permissions, result verification, broadcasts, and history workflows; design delivery does not establish operational readiness.

**Application foundation:** the root README defines local setup, API conventions, private storage, audit/idempotency/jobs, verification and CI. Phase 3 provides public/access-required interface layouts and infrastructure; Turnkey identity and real protected account workflows remain Phase 4. Local/test storage is private filesystem storage; production storage uses a non-public S3 bucket with public access blocked. A verified server principal is required for media and operations endpoints; no public role selector or development identity bypass is permitted.

**Phase 4 implementation:** Immortalz-owned auth and account components use headless Turnkey SDKs, NestJS identity/session verification, durable provisioning reconciliation and Solana wallet references. Local database and browser fixtures exercise the integration boundaries; actual email/passkey/wallet acceptance remains open until the user supplies development credentials and completes the real-provider rehearsal.

**Phase 7/8 implementation:** `docs/TEAMS_ELIGIBILITY.md` documents team membership, historical names, capacity transactions, immutable readiness policies, scoped cases and the integration contract for later competition phases. Local implementation and verification do not close deferred Turnkey or real observation rehearsals.

**Tournament and admission delivery:** `docs/COMPETITIONS_ADMISSIONS.md` and `docs/MVP_WORKFLOWS.md` describe moderated, scoped tournaments, official seasons, server-time admission, FIFO reserved offers, audited late applications, deadline closure/reopening, roster locks and cancellation. Application submission remains separate from admission. Real identity and operator acceptance remain deferred.

**Phase 11/12 implementation:** `docs/MATCH_OPERATIONS.md` records draw planning/revisions, stable match creation, schedule conflicts, encrypted room distribution and guarded attendance/start/end/review workflows. Verified qualification/result production and live broadcast remain separate later-phase responsibilities.

**Verified competition operations:** `docs/MVP_WORKFLOWS.md` documents assigned-auditor draft/submission, independent verification, verified-source series standings, additional audited tiebreak matches, qualification, finals and official season history. Reviewed corrections preserve source revisions, supersede qualification effects and awards, and explicitly replace affected downstream matches with new replay identities. Drafts, stream completion and unplayed byes cannot generate played-match eligibility activity.

**Notifications, registry and records:** The authenticated inbox supports read status, preferences, essential notices and retry visibility; server-side Resend delivery remains subject to actual sender/receipt acceptance. Durable inactivity and private-media maintenance protect live teams and disputes while preserving history. Off-chain awards enforce issuer/category/recipient and verified-final provenance. Solana publication/signing/program selection, retries and on-chain correction references remain deferred; no local award is represented as an on-chain transaction.

**Broadcast and public pages:** `docs/REVIEWS_BROADCAST.md` and `docs/PUBLIC_COMPETITIONS.md` document LiveKit capture/publish/read-only playback, signed webhooks, shutdown and stable public URLs. Public finals and season tables consume actual verified producers. Actual external observation/capture/audio, real Turnkey and LiveKit, provider revocation, two-match/100-viewer capacity and production deployment remain acceptance gates. Synthetic sessions and provider fixtures do not satisfy them.

**Release preparation:** `docs/LAUNCH_RUNBOOK.md` records service setup, staff rehearsal, encrypted backup/restore, rollback and release evidence. Disposable local browser, native PostgreSQL, accessibility and encrypted restore checks establish their tested boundaries only; production availability/recovery and real-provider acceptance require separate evidence. The local board tracks remaining tasks and dependencies across the same 20 baseline phases.
