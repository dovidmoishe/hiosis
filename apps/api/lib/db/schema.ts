import { sql } from 'drizzle-orm';
import {
  boolean,
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// SQL migrations, not runtime schema push, are the deployment contract.
// Policy JSON contains versioned rules; identity and scope use relational keys.
export type PolicyDocument = Record<string, unknown>;
const id = () => uuid('id').defaultRandom().primaryKey();
const at = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date' });
const created = () => at('created_at').defaultNow().notNull();
const version = () => integer('version').default(1).notNull();
const document = (name: string) =>
  jsonb(name).$type<PolicyDocument>().notNull();

export const tournamentCategory = pgEnum('tournament_category', [
  'official',
  'community',
  'publisher',
]);
export const tournamentState = pgEnum('tournament_state', [
  'draft',
  'published',
  'registration_open',
  'registration_closed',
  'participants_locked',
  'scheduled',
  'in_progress',
  'completed',
  'archived',
  'cancelled',
]);
export const matchState = pgEnum('match_state', [
  'scheduled',
  'awaiting_attendance',
  'in_progress',
  'awaiting_results',
  'under_review',
  'completed',
  'disputed',
  'cancelled',
]);
export const streamState = pgEnum('stream_state', [
  'ready',
  'live',
  'interrupted',
  'ended',
  'unavailable',
  'cancelled',
]);
export const applicationState = pgEnum('application_state', [
  'submitted',
  'under_review',
  'accepted',
  'rejected',
  'waitlisted',
  'withdrawn',
]);
export const resultState = pgEnum('result_state', [
  'draft',
  'submitted',
  'verified',
  'superseded',
  'rejected',
]);
export const progressionState = pgEnum('progression_state', [
  'pending',
  'qualified',
  'eliminated',
  'disqualified',
  'withdrawn',
]);
export const jobState = pgEnum('job_state', [
  'pending',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]);

// Identity: Turnkey identifiers are references, never private keys or seeds.
export const users = pgTable(
  'users',
  {
    id: id(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    emailVerifiedAt: at('email_verified_at'),
    profileCompletedAt: at('profile_completed_at'),
    disabledAt: at('disabled_at'),
    anonymisedAt: at('anonymised_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    uniqueIndex('users_email_uq')
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} is not null`),
  ],
);

export const authIdentities = pgTable(
  'auth_identities',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    turnkeyOrganisationId: text('turnkey_organisation_id').notNull(),
    turnkeyUserId: text('turnkey_user_id').notNull(),
    linkedAt: created(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    unique('auth_identity_provider_uq').on(
      t.turnkeyOrganisationId,
      t.turnkeyUserId,
    ),
    index('auth_identity_user_idx').on(t.userId),
  ],
);

export const wallets = pgTable(
  'wallets',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    purpose: text('purpose').notNull().default('embedded_identity'),
    turnkeyOrganisationId: text('turnkey_organisation_id').notNull(),
    turnkeyWalletId: text('turnkey_wallet_id'),
    state: text('state').notNull().default('pending'),
    provisioningKey: text('provisioning_key').notNull().unique(),
    lastErrorCode: text('last_error_code'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('wallet_user_purpose_uq').on(t.userId, t.purpose),
    unique('wallet_provider_uq').on(t.turnkeyOrganisationId, t.turnkeyWalletId),
    check(
      'wallet_state_ck',
      sql`${t.state} in ('pending','ready','failed','disabled')`,
    ),
  ],
);

export const walletAccounts = pgTable(
  'wallet_accounts',
  {
    id: id(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id),
    chainNamespace: text('chain_namespace').notNull(),
    chainReference: text('chain_reference').notNull(),
    address: text('address').notNull(),
    derivationPath: text('derivation_path'),
    createdAt: created(),
  },
  (t) => [
    unique('wallet_account_chain_uq').on(
      t.walletId,
      t.chainNamespace,
      t.chainReference,
      t.address,
    ),
  ],
);

// Application sessions are opaque, revocable credentials. Only their hashes are stored.
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    identityId: uuid('identity_id')
      .notNull()
      .references(() => authIdentities.id),
    tokenHash: text('token_hash').notNull().unique(),
    providerSessionHash: text('provider_session_hash').notNull().unique(),
    publicKey: text('public_key').notNull(),
    staffVerifiedUntil: at('staff_verified_until'),
    expiresAt: at('expires_at'),
    revokedAt: at('revoked_at'),
    createdAt: created(),
  },
  (t) => [index('auth_session_user_idx').on(t.userId)],
);

// Staff proof is session-bound; Turnkey remains the credential registry.
export const staffAuthChallenges = pgTable(
  'staff_auth_challenges',
  {
    id: id(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => authSessions.id),
    challenge: text('challenge').notNull().unique(),
    expiresAt: at('expires_at').notNull(),
    usedAt: at('used_at'),
    createdAt: created(),
  },
  (t) => [index('staff_challenge_session_idx').on(t.sessionId)],
);

export const staffPasskeyCounters = pgTable(
  'staff_passkey_counters',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    credentialId: text('credential_id').notNull(),
    publicKeyHash: text('public_key_hash').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull(),
  },
  (t) => [
    unique('staff_counter_credential_uq').on(t.userId, t.credentialId),
    check('staff_counter_ck', sql`${t.counter} >= 0`),
  ],
);

export const authChallenges = pgTable(
  'auth_challenges',
  {
    id: id(),
    email: text('email').notNull(),
    publicKey: text('public_key').notNull(),
    purpose: text('purpose').notNull(),
    otpId: text('otp_id').notNull(),
    verificationHash: text('verification_hash'),
    attempts: integer('attempts').notNull().default(0),
    completedAt: at('completed_at'),
    expiresAt: at('expires_at').notNull(),
    createdAt: created(),
  },
  (t) => [
    check(
      'auth_challenge_purpose_ck',
      sql`${t.purpose} in ('login', 'recovery')`,
    ),
  ],
);

// Fixed windows shared by all API replicas; keys contain hashes, never raw contacts/IPs.
export const authRateLimits = pgTable('auth_rate_limits', {
  key: text('key').primaryKey(),
  windowStartedAt: at('window_started_at').notNull(),
  count: integer('count').notNull(),
});

export const authSessionChallenges = pgTable('auth_session_challenges', {
  id: id(),
  publicKey: text('public_key').notNull(),
  expiresAt: at('expires_at').notNull(),
  usedAt: at('used_at'),
});

// A durable marker survives a provider timeout or a rolled-back local signup.
// An ambiguous remote creation is reconciled/read-only, never blindly repeated.
export const authProvisioning = pgTable('auth_provisioning', {
  contactHash: text('contact_hash').primaryKey(),
  organisationId: text('organisation_id'),
  startedAt: created(),
});

export const games = pgTable(
  'games',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    activeTeamCapacity: integer('active_team_capacity'),
    rosterMin: integer('roster_min').notNull(),
    rosterMax: integer('roster_max').notNull(),
    lineupSize: integer('lineup_size').notNull(),
    requiredActiveMembers: integer('required_active_members').notNull(),
    // Accepted baseline: exactly one concurrent membership per title.
    maxConcurrentTeamsPerPlayer: integer('max_concurrent_teams_per_player')
      .notNull()
      .default(1),
    policy: document('policy'),
    publishedAt: at('published_at'),
    archivedAt: at('archived_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    check(
      'game_roster_ck',
      sql`${t.rosterMin} > 0 and ${t.rosterMax} >= ${t.rosterMin} and ${t.lineupSize} > 0 and ${t.lineupSize} <= ${t.rosterMax} and ${t.requiredActiveMembers} between 1 and ${t.rosterMax}`,
    ),
    check(
      'game_capacity_ck',
      sql`${t.activeTeamCapacity} is null or ${t.activeTeamCapacity} > 0`,
    ),
    check(
      'game_publication_ck',
      sql`${t.publishedAt} is null or coalesce((${t.policy}->>'catalogueVersion' = '1' and jsonb_typeof(${t.policy}->'formats') = 'array' and jsonb_array_length(${t.policy}->'formats') > 0 and ${t.policy}->'formats' <@ '["single_elimination","placement_heats"]'::jsonb and (${t.policy}->>'substitutes')::integer = ${t.rosterMax}-${t.lineupSize} and ${t.lineupSize} <= ${t.rosterMin} and ${t.requiredActiveMembers} >= ${t.lineupSize}),false)`,
    ),
    check(
      'game_membership_limit_ck',
      sql`${t.maxConcurrentTeamsPerPlayer} = 1`,
    ),
  ],
);

export const playerGameProfiles = pgTable(
  'player_game_profiles',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    handle: text('handle'),
    confirmedBy: uuid('confirmed_by').references(() => users.id),
    confirmedAt: at('confirmed_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('player_game_profile_uq').on(t.userId, t.gameId),
    check(
      'profile_confirmation_ck',
      sql`(${t.confirmedBy} is null) = (${t.confirmedAt} is null)`,
    ),
  ],
);

export const organisations = pgTable(
  'organisations',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: at('approved_at'),
    suspendedAt: at('suspended_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    check(
      'organisation_approval_ck',
      sql`(${t.approvedBy} is null) = (${t.approvedAt} is null)`,
    ),
  ],
);

export const organisationMembers = pgTable(
  'organisation_members',
  {
    id: id(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    joinedAt: created(),
    leftAt: at('left_at'),
  },
  (t) => [
    uniqueIndex('organisation_member_active_uq')
      .on(t.organisationId, t.userId)
      .where(sql`${t.leftAt} is null`),
  ],
);

export const organisationGames = pgTable(
  'organisation_games',
  {
    id: id(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    uniqueIndex('organisation_game_active_uq')
      .on(t.organisationId, t.gameId)
      .where(sql`${t.revokedAt} is null`),
  ],
);

export const teams = pgTable(
  'teams',
  {
    id: id(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    normalisedName: text('normalised_name').notNull(),
    state: text('state').notNull().default('active'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('team_id_game_uq').on(t.id, t.gameId),
    unique('team_name_game_uq').on(t.gameId, t.normalisedName),
    check(
      'team_normalised_name_ck',
      sql`${t.normalisedName} = lower(btrim(regexp_replace(${t.name}, '[[:space:]]+', ' ', 'g'))) and length(${t.normalisedName}) between 2 and 80`,
    ),
    check(
      'team_state_ck',
      sql`${t.state} in ('active','at_risk','inactive','suspended','archived')`,
    ),
  ],
);

export const teamMembers = pgTable(
  'team_members',
  {
    id: id(),
    teamId: uuid('team_id').notNull(),
    gameId: uuid('game_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    joinedAt: created(),
    chatReadThrough: integer('chat_read_through').notNull().default(0),
    leftAt: at('left_at'),
    leaveReason: text('leave_reason'),
  },
  (t) => [
    foreignKey({
      columns: [t.teamId, t.gameId],
      foreignColumns: [teams.id, teams.gameId],
    }),
    unique('member_id_team_user_uq').on(t.id, t.teamId, t.userId),
    uniqueIndex('team_member_active_uq')
      .on(t.teamId, t.userId)
      .where(sql`${t.leftAt} is null`),
    uniqueIndex('player_one_active_team_per_game_uq')
      .on(t.userId, t.gameId)
      .where(sql`${t.leftAt} is null`),
    index('team_member_user_idx').on(t.userId),
    check(
      'membership_dates_ck',
      sql`${t.leftAt} is null or ${t.leftAt} >= ${t.joinedAt}`,
    ),
  ],
);

export const teamInvitations = pgTable(
  'team_invitations',
  {
    id: id(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id),
    state: text('state').notNull().default('pending'),
    expiresAt: at('expires_at').notNull(),
    respondedAt: at('responded_at'),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex('team_invitation_pending_uq')
      .on(t.teamId, t.userId)
      .where(sql`${t.state} = 'pending'`),
    check(
      'invitation_state_ck',
      sql`${t.state} in ('pending','accepted','rejected','expired','revoked')`,
    ),
    check('invitation_expiry_ck', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

export const teamJoinRequests = pgTable(
  'team_join_requests',
  {
    id: id(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    state: text('state').notNull().default('pending'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: at('reviewed_at'),
    reason: text('reason'),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex('team_request_pending_uq')
      .on(t.teamId, t.userId)
      .where(sql`${t.state} = 'pending'`),
    check(
      'join_request_state_ck',
      sql`${t.state} in ('pending','accepted','rejected','withdrawn')`,
    ),
  ],
);

export const ownershipTransfers = pgTable(
  'ownership_transfers',
  {
    id: id(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    fromUserId: uuid('from_user_id')
      .notNull()
      .references(() => users.id),
    toUserId: uuid('to_user_id')
      .notNull()
      .references(() => users.id),
    state: text('state').notNull().default('pending'),
    expiresAt: at('expires_at').notNull(),
    resolvedAt: at('resolved_at'),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex('team_transfer_pending_uq')
      .on(t.teamId)
      .where(sql`${t.state} = 'pending'`),
    check('transfer_people_ck', sql`${t.fromUserId} <> ${t.toUserId}`),
    check(
      'transfer_state_ck',
      sql`${t.state} in ('pending','accepted','rejected','expired','cancelled')`,
    ),
  ],
);

export const registryAllocations = pgTable(
  'registry_allocations',
  {
    id: id(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    teamId: uuid('team_id').notNull(),
    allocatedAt: created(),
    releasedAt: at('released_at'),
    releaseReason: text('release_reason'),
  },
  (t) => [
    foreignKey({
      columns: [t.teamId, t.gameId],
      foreignColumns: [teams.id, teams.gameId],
    }),
    uniqueIndex('registry_team_active_uq')
      .on(t.teamId)
      .where(sql`${t.releasedAt} is null`),
    index('registry_capacity_idx')
      .on(t.gameId)
      .where(sql`${t.releasedAt} is null`),
    check(
      'registry_release_ck',
      sql`${t.releasedAt} is null or (${t.releasedAt} >= ${t.allocatedAt} and ${t.releaseReason} is not null)`,
    ),
  ],
);

export const teamActivity = pgTable(
  'team_activity',
  {
    id: id(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    type: text('type').notNull(),
    sourceKey: text('source_key').notNull().unique(),
    occurredAt: at('occurred_at').notNull(),
    details: document('details'),
    createdAt: created(),
  },
  (t) => [index('team_activity_recent_idx').on(t.teamId, t.occurredAt)],
);

export const inactivityCases = pgTable(
  'inactivity_cases',
  {
    id: id(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    policySnapshot: document('policy_snapshot'),
    state: text('state').notNull().default('warned'),
    warnedAt: created(),
    responseDeadline: at('response_deadline').notNull(),
    resolvedAt: at('resolved_at'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    reason: text('reason').notNull(),
  },
  (t) => [
    uniqueIndex('inactivity_open_uq')
      .on(t.teamId)
      .where(sql`${t.resolvedAt} is null`),
    check(
      'inactivity_state_ck',
      sql`${t.state} in ('warned','protected','restored','released','reactivation_requested','reactivated','rejected')`,
    ),
  ],
);

export const seasons = pgTable(
  'seasons',
  {
    id: id(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    archivedAt: at('archived_at'),
    createdAt: created(),
  },
  (t) => [
    unique('season_game_slug_uq').on(t.gameId, t.slug),
    unique('season_id_game_uq').on(t.id, t.gameId),
    check('season_dates_ck', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const tournaments = pgTable(
  'tournaments',
  {
    id: id(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    seasonId: uuid('season_id'),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    organisationId: uuid('organisation_id').references(() => organisations.id),
    associatedTeamId: uuid('associated_team_id'),
    category: tournamentCategory('category').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    slug: text('slug').notNull().unique(),
    state: tournamentState('state').notNull().default('draft'),
    capacity: integer('capacity').notNull(),
    registrationOpensAt: at('registration_opens_at').notNull(),
    registrationClosesAt: at('registration_closes_at').notNull(),
    participantLockAt: at('participant_lock_at').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at'),
    registrationClosedAt: at('registration_closed_at'),
    publishedAt: at('published_at'),
    closedAt: at('closed_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('tournament_id_game_uq').on(t.id, t.gameId),
    unique('tournament_id_category_uq').on(t.id, t.category),
    foreignKey({
      columns: [t.seasonId, t.gameId],
      foreignColumns: [seasons.id, seasons.gameId],
    }),
    foreignKey({
      columns: [t.associatedTeamId, t.gameId],
      foreignColumns: [teams.id, teams.gameId],
    }),
    check('tournament_capacity_ck', sql`${t.capacity} > 1`),
    check(
      'tournament_dates_ck',
      sql`${t.registrationClosesAt} > ${t.registrationOpensAt} and ${t.participantLockAt} >= ${t.registrationClosesAt} and ${t.startsAt} >= ${t.participantLockAt} and (${t.endsAt} is null or ${t.endsAt} >= ${t.startsAt})`,
    ),
    check(
      'tournament_ownership_ck',
      sql`(${t.category} = 'official' and ${t.organisationId} is null) or (${t.category} = 'community' and ${t.seasonId} is null and ${t.organisationId} is null) or (${t.category} = 'publisher' and ${t.seasonId} is null and ${t.organisationId} is not null)`,
    ),
    index('tournament_discovery_idx').on(t.state, t.startsAt),
  ],
);

export const permissionGrants = pgTable(
  'permission_grants',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    capability: text('capability').notNull(),
    platformScope: boolean('platform_scope').notNull().default(false),
    teamId: uuid('team_id').references(() => teams.id),
    tournamentId: uuid('tournament_id').references(() => tournaments.id),
    organisationId: uuid('organisation_id').references(() => organisations.id),
    grantedBy: uuid('granted_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    check(
      'grant_one_scope_ck',
      sql`(case when ${t.platformScope} then 1 else 0 end) + num_nonnulls(${t.teamId}, ${t.tournamentId}, ${t.organisationId}) = 1`,
    ),
    uniqueIndex('grant_platform_active_uq')
      .on(t.userId, t.capability)
      .where(sql`${t.platformScope} and ${t.revokedAt} is null`),
    uniqueIndex('grant_team_active_uq')
      .on(t.userId, t.capability, t.teamId)
      .where(sql`${t.teamId} is not null and ${t.revokedAt} is null`),
    uniqueIndex('grant_tournament_active_uq')
      .on(t.userId, t.capability, t.tournamentId)
      .where(sql`${t.tournamentId} is not null and ${t.revokedAt} is null`),
    uniqueIndex('grant_org_active_uq')
      .on(t.userId, t.capability, t.organisationId)
      .where(sql`${t.organisationId} is not null and ${t.revokedAt} is null`),
  ],
);

export const suspensions = pgTable(
  'suspensions',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id),
    teamId: uuid('team_id').references(() => teams.id),
    gameId: uuid('game_id').references(() => games.id),
    tournamentId: uuid('tournament_id').references(() => tournaments.id),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at'),
    reason: text('reason').notNull(),
    issuedBy: uuid('issued_by')
      .notNull()
      .references(() => users.id),
    revokedAt: at('revoked_at'),
    createdAt: created(),
  },
  (t) => [
    check(
      'suspension_subject_ck',
      sql`num_nonnulls(${t.userId}, ${t.teamId}) = 1`,
    ),
    check(
      'suspension_scope_ck',
      sql`num_nonnulls(${t.gameId}, ${t.tournamentId}) <= 1`,
    ),
    check(
      'suspension_dates_ck',
      sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`,
    ),
  ],
);

export const eligibilityPolicies = pgTable(
  'eligibility_policies',
  {
    id: id(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    tournamentId: uuid('tournament_id'),
    revision: integer('revision').notNull(),
    requirements: document('requirements'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    publishedAt: at('published_at'),
  },
  (t) => [
    unique('eligibility_policy_id_game_uq').on(t.id, t.gameId),
    foreignKey({
      columns: [t.tournamentId, t.gameId],
      foreignColumns: [tournaments.id, tournaments.gameId],
    }),
    uniqueIndex('eligibility_game_revision_uq')
      .on(t.gameId, t.revision)
      .where(sql`${t.tournamentId} is null`),
    uniqueIndex('eligibility_tournament_revision_uq')
      .on(t.tournamentId, t.revision)
      .where(sql`${t.tournamentId} is not null`),
    check('eligibility_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const ruleVersions = pgTable(
  'rule_versions',
  {
    id: id(),
    tournamentId: uuid('tournament_id').notNull(),
    gameId: uuid('game_id').notNull(),
    revision: integer('revision').notNull(),
    eligibilityPolicyId: uuid('eligibility_policy_id').notNull(),
    format: text('format').notNull(),
    rosterMin: integer('roster_min').notNull(),
    rosterMax: integer('roster_max').notNull(),
    lineupSize: integer('lineup_size').notNull(),
    rules: document('rules'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    changeReason: text('change_reason').notNull(),
    createdAt: created(),
    publishedAt: at('published_at'),
  },
  (t) => [
    unique('rules_tournament_revision_uq').on(t.tournamentId, t.revision),
    unique('rules_id_tournament_uq').on(t.id, t.tournamentId),
    foreignKey({
      columns: [t.tournamentId, t.gameId],
      foreignColumns: [tournaments.id, tournaments.gameId],
    }),
    foreignKey({
      columns: [t.eligibilityPolicyId, t.gameId],
      foreignColumns: [eligibilityPolicies.id, eligibilityPolicies.gameId],
    }),
    check(
      'rules_roster_ck',
      sql`${t.rosterMin} > 0 and ${t.rosterMax} >= ${t.rosterMin} and ${t.lineupSize} between 1 and ${t.rosterMax}`,
    ),
    check('rules_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const eligibilityEvaluations = pgTable(
  'eligibility_evaluations',
  {
    id: id(),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => eligibilityPolicies.id),
    userId: uuid('user_id').references(() => users.id),
    teamId: uuid('team_id').references(() => teams.id),
    checkpoint: text('checkpoint').notNull(),
    eligible: boolean('eligible').notNull(),
    progress: document('progress'),
    evaluatedAt: created(),
    expiresAt: at('expires_at'),
  },
  (t) => [
    check(
      'eligibility_subject_ck',
      sql`num_nonnulls(${t.userId}, ${t.teamId}) = 1`,
    ),
    index('eligibility_team_recent_idx').on(t.teamId, t.evaluatedAt),
    index('eligibility_user_recent_idx').on(t.userId, t.evaluatedAt),
  ],
);

export const applications = pgTable(
  'applications',
  {
    id: id(),
    tournamentId: uuid('tournament_id').notNull(),
    teamId: uuid('team_id').notNull(),
    gameId: uuid('game_id').notNull(),
    ruleVersionId: uuid('rule_version_id').notNull(),
    appliedBy: uuid('applied_by')
      .notNull()
      .references(() => users.id),
    evaluationId: uuid('evaluation_id')
      .notNull()
      .references(() => eligibilityEvaluations.id),
    state: applicationState('state').notNull().default('submitted'),
    submittedAt: created(),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: at('reviewed_at'),
    decisionReason: text('decision_reason'),
    lateOverrideReason: text('late_override_reason'),
    version: version(),
  },
  (t) => [
    unique('application_team_tournament_uq').on(t.tournamentId, t.teamId),
    unique('application_identity_uq').on(
      t.id,
      t.tournamentId,
      t.teamId,
      t.gameId,
    ),
    foreignKey({
      columns: [t.tournamentId, t.gameId],
      foreignColumns: [tournaments.id, tournaments.gameId],
    }),
    foreignKey({
      columns: [t.teamId, t.gameId],
      foreignColumns: [teams.id, teams.gameId],
    }),
    foreignKey({
      columns: [t.ruleVersionId, t.tournamentId],
      foreignColumns: [ruleVersions.id, ruleVersions.tournamentId],
    }),
    index('application_review_idx').on(t.tournamentId, t.state, t.submittedAt),
  ],
);

export const entries = pgTable(
  'entries',
  {
    id: id(),
    applicationId: uuid('application_id').notNull().unique(),
    tournamentId: uuid('tournament_id').notNull(),
    teamId: uuid('team_id').notNull(),
    gameId: uuid('game_id').notNull(),
    acceptedBy: uuid('accepted_by')
      .notNull()
      .references(() => users.id),
    acceptedAt: created(),
    releasedAt: at('released_at'),
    releaseReason: text('release_reason'),
    seed: integer('seed'),
    progression: progressionState('progression').notNull().default('pending'),
    version: version(),
  },
  (t) => [
    unique('entry_team_tournament_uq').on(t.tournamentId, t.teamId),
    unique('entry_id_tournament_uq').on(t.id, t.tournamentId),
    unique('entry_id_team_uq').on(t.id, t.teamId),
    foreignKey({
      columns: [t.applicationId, t.tournamentId, t.teamId, t.gameId],
      foreignColumns: [
        applications.id,
        applications.tournamentId,
        applications.teamId,
        applications.gameId,
      ],
    }),
    index('entry_capacity_idx')
      .on(t.tournamentId)
      .where(sql`${t.releasedAt} is null`),
    check(
      'entry_release_ck',
      sql`${t.releasedAt} is null or (${t.releasedAt} >= ${t.acceptedAt} and ${t.releaseReason} is not null)`,
    ),
    check('entry_seed_ck', sql`${t.seed} is null or ${t.seed} > 0`),
  ],
);

export const rosterSnapshots = pgTable(
  'roster_snapshots',
  {
    id: id(),
    entryId: uuid('entry_id').notNull(),
    teamId: uuid('team_id').notNull(),
    ruleVersionId: uuid('rule_version_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    revision: integer('revision').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    createdAt: created(),
    lockedAt: at('locked_at'),
  },
  (t) => [
    unique('roster_entry_revision_uq').on(t.entryId, t.revision),
    unique('roster_id_team_uq').on(t.id, t.teamId),
    unique('roster_id_entry_uq').on(t.id, t.entryId),
    foreignKey({
      columns: [t.entryId, t.teamId],
      foreignColumns: [entries.id, entries.teamId],
    }),
    foreignKey({
      columns: [t.entryId, t.tournamentId],
      foreignColumns: [entries.id, entries.tournamentId],
    }),
    foreignKey({
      columns: [t.ruleVersionId, t.tournamentId],
      foreignColumns: [ruleVersions.id, ruleVersions.tournamentId],
    }),
    check('roster_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const rosterPlayers = pgTable(
  'roster_players',
  {
    id: id(),
    rosterId: uuid('roster_id').notNull(),
    teamId: uuid('team_id').notNull(),
    membershipId: uuid('membership_id').notNull(),
    userId: uuid('user_id').notNull(),
    displayNameSnapshot: text('display_name_snapshot').notNull(),
    handleSnapshot: text('handle_snapshot'),
    substitute: boolean('substitute').notNull().default(false),
  },
  (t) => [
    unique('roster_player_uq').on(t.rosterId, t.userId),
    unique('roster_player_id_roster_uq').on(t.id, t.rosterId),
    foreignKey({
      columns: [t.rosterId, t.teamId],
      foreignColumns: [rosterSnapshots.id, rosterSnapshots.teamId],
    }),
    foreignKey({
      columns: [t.membershipId, t.teamId, t.userId],
      foreignColumns: [teamMembers.id, teamMembers.teamId, teamMembers.userId],
    }),
  ],
);

export const waitingListEntries = pgTable(
  'waiting_list_entries',
  {
    id: id(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id)
      .unique(),
    tournamentId: uuid('tournament_id').notNull(),
    teamId: uuid('team_id').notNull(),
    gameId: uuid('game_id').notNull(),
    position: integer('position').notNull(),
    joinedAt: created(),
    removedAt: at('removed_at'),
    reason: text('reason'),
  },
  (t) => [
    unique('waitlist_id_tournament_uq').on(t.id, t.tournamentId),
    foreignKey({
      columns: [t.applicationId, t.tournamentId, t.teamId, t.gameId],
      foreignColumns: [
        applications.id,
        applications.tournamentId,
        applications.teamId,
        applications.gameId,
      ],
    }),
    uniqueIndex('waitlist_active_position_uq')
      .on(t.tournamentId, t.position)
      .where(sql`${t.removedAt} is null`),
    check('waitlist_position_ck', sql`${t.position} > 0`),
  ],
);

export const waitingListOffers = pgTable(
  'waiting_list_offers',
  {
    id: id(),
    waitingListEntryId: uuid('waiting_list_entry_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    offeredBy: uuid('offered_by')
      .notNull()
      .references(() => users.id),
    offeredAt: created(),
    expiresAt: at('expires_at').notNull(),
    state: text('state').notNull().default('pending'),
    respondedAt: at('responded_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.waitingListEntryId, t.tournamentId],
      foreignColumns: [waitingListEntries.id, waitingListEntries.tournamentId],
    }),
    uniqueIndex('waitlist_offer_pending_uq')
      .on(t.waitingListEntryId)
      .where(sql`${t.state} = 'pending'`),
    check(
      'offer_state_ck',
      sql`${t.state} in ('pending','accepted','declined','expired','revoked')`,
    ),
    check('offer_expiry_ck', sql`${t.expiresAt} > ${t.offeredAt}`),
  ],
);

export const stages = pgTable(
  'stages',
  {
    id: id(),
    tournamentId: uuid('tournament_id')
      .notNull()
      .references(() => tournaments.id),
    ruleVersionId: uuid('rule_version_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    name: text('name').notNull(),
    format: text('format').notNull(),
    configuration: document('configuration'),
    state: text('state').notNull().default('draft'),
    lockedAt: at('locked_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('stage_tournament_ordinal_uq').on(t.tournamentId, t.ordinal),
    unique('stage_id_tournament_uq').on(t.id, t.tournamentId),
    foreignKey({
      columns: [t.ruleVersionId, t.tournamentId],
      foreignColumns: [ruleVersions.id, ruleVersions.tournamentId],
    }),
    check('stage_ordinal_ck', sql`${t.ordinal} > 0`),
    check(
      'stage_state_ck',
      sql`${t.state} in ('draft','published','in_progress','paused','completed','cancelled')`,
    ),
  ],
);

export const drawRevisions = pgTable(
  'draw_revisions',
  {
    id: id(),
    stageId: uuid('stage_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    revision: integer('revision').notNull(),
    method: text('method').notNull(),
    inputs: document('inputs'),
    randomSeed: text('random_seed'),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    publishedAt: at('published_at'),
    supersededAt: at('superseded_at'),
    lockedAt: at('locked_at'),
  },
  (t) => [
    unique('draw_stage_revision_uq').on(t.stageId, t.revision),
    unique('draw_id_stage_tournament_uq').on(t.id, t.stageId, t.tournamentId),
    foreignKey({
      columns: [t.stageId, t.tournamentId],
      foreignColumns: [stages.id, stages.tournamentId],
    }),
    uniqueIndex('draw_current_published_uq')
      .on(t.stageId)
      .where(sql`${t.publishedAt} is not null and ${t.supersededAt} is null`),
    check('draw_method_ck', sql`${t.method} in ('manual','random','seeded')`),
    check('draw_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const heats = pgTable(
  'heats',
  {
    id: id(),
    stageId: uuid('stage_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    name: text('name').notNull(),
  },
  (t) => [
    unique('heat_stage_ordinal_uq').on(t.stageId, t.ordinal),
    unique('heat_identity_uq').on(t.id, t.stageId, t.tournamentId),
    foreignKey({
      columns: [t.stageId, t.tournamentId],
      foreignColumns: [stages.id, stages.tournamentId],
    }),
    check('heat_ordinal_ck', sql`${t.ordinal} > 0`),
  ],
);

export const matches = pgTable(
  'matches',
  {
    id: id(),
    tournamentId: uuid('tournament_id').notNull(),
    stageId: uuid('stage_id').notNull(),
    heatId: uuid('heat_id'),
    ordinal: integer('ordinal').notNull(),
    state: matchState('state').notNull().default('scheduled'),
    scheduledAt: at('scheduled_at'),
    scheduledEndAt: at('scheduled_end_at'),
    startedAt: at('started_at'),
    endedAt: at('ended_at'),
    cancellationReason: text('cancellation_reason'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('match_stage_ordinal_uq').on(t.stageId, t.ordinal),
    unique('match_id_tournament_uq').on(t.id, t.tournamentId),
    unique('match_id_stage_tournament_uq').on(t.id, t.stageId, t.tournamentId),
    foreignKey({
      columns: [t.stageId, t.tournamentId],
      foreignColumns: [stages.id, stages.tournamentId],
    }),
    foreignKey({
      columns: [t.heatId, t.stageId, t.tournamentId],
      foreignColumns: [heats.id, heats.stageId, heats.tournamentId],
    }),
    index('match_schedule_idx').on(t.scheduledAt, t.state),
    check('match_ordinal_ck', sql`${t.ordinal} > 0`),
    check(
      'match_schedule_dates_ck',
      sql`${t.scheduledEndAt} is null or (${t.scheduledAt} is not null and ${t.scheduledEndAt} > ${t.scheduledAt})`,
    ),
    check(
      'match_actual_dates_ck',
      sql`${t.endedAt} is null or (${t.startedAt} is not null and ${t.endedAt} >= ${t.startedAt})`,
    ),
  ],
);

// Slots hold the versioned draw. Future qualifiers and byes are not fake entries.
export const drawSlots = pgTable(
  'draw_slots',
  {
    id: id(),
    drawRevisionId: uuid('draw_revision_id').notNull(),
    stageId: uuid('stage_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    matchId: uuid('match_id').notNull(),
    position: integer('position').notNull(),
    entryId: uuid('entry_id'),
    sourceMatchId: uuid('source_match_id'),
    sourcePlacement: integer('source_placement'),
    bye: boolean('bye').notNull().default(false),
  },
  (t) => [
    unique('draw_match_position_uq').on(
      t.drawRevisionId,
      t.matchId,
      t.position,
    ),
    foreignKey({
      columns: [t.drawRevisionId, t.stageId, t.tournamentId],
      foreignColumns: [
        drawRevisions.id,
        drawRevisions.stageId,
        drawRevisions.tournamentId,
      ],
    }),
    foreignKey({
      columns: [t.matchId, t.stageId, t.tournamentId],
      foreignColumns: [matches.id, matches.stageId, matches.tournamentId],
    }),
    foreignKey({
      columns: [t.entryId, t.tournamentId],
      foreignColumns: [entries.id, entries.tournamentId],
    }),
    foreignKey({
      columns: [t.sourceMatchId, t.tournamentId],
      foreignColumns: [matches.id, matches.tournamentId],
    }),
    check(
      'draw_slot_source_ck',
      sql`num_nonnulls(${t.entryId}, ${t.sourceMatchId}) + case when ${t.bye} then 1 else 0 end = 1`,
    ),
    check(
      'draw_source_placement_ck',
      sql`(${t.sourceMatchId} is null and ${t.sourcePlacement} is null) or (${t.sourceMatchId} is not null and ${t.sourcePlacement} is not null and ${t.sourcePlacement} > 0 and ${t.sourceMatchId} <> ${t.matchId})`,
    ),
    check('draw_slot_position_ck', sql`${t.position} > 0`),
  ],
);

export const matchParticipants = pgTable(
  'match_participants',
  {
    id: id(),
    matchId: uuid('match_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    rosterId: uuid('roster_id').notNull(),
    position: integer('position').notNull(),
    attendance: text('attendance').notNull().default('pending'),
    checkedBy: uuid('checked_by').references(() => users.id),
    checkedAt: at('checked_at'),
  },
  (t) => [
    unique('match_participant_entry_uq').on(t.matchId, t.entryId),
    unique('match_participant_position_uq').on(t.matchId, t.position),
    unique('participant_id_match_uq').on(t.id, t.matchId),
    unique('participant_id_roster_uq').on(t.id, t.rosterId),
    foreignKey({
      columns: [t.matchId, t.tournamentId],
      foreignColumns: [matches.id, matches.tournamentId],
    }),
    foreignKey({
      columns: [t.entryId, t.tournamentId],
      foreignColumns: [entries.id, entries.tournamentId],
    }),
    foreignKey({
      columns: [t.rosterId, t.entryId],
      foreignColumns: [rosterSnapshots.id, rosterSnapshots.entryId],
    }),
    check(
      'participant_attendance_ck',
      sql`${t.attendance} in ('pending','present','absent','excused')`,
    ),
    check('participant_position_ck', sql`${t.position} > 0`),
  ],
);

export const matchLineups = pgTable(
  'match_lineups',
  {
    id: id(),
    participantId: uuid('participant_id').notNull(),
    rosterId: uuid('roster_id').notNull(),
    rosterPlayerId: uuid('roster_player_id').notNull(),
  },
  (t) => [
    unique('lineup_player_uq').on(t.participantId, t.rosterPlayerId),
    foreignKey({
      columns: [t.participantId, t.rosterId],
      foreignColumns: [matchParticipants.id, matchParticipants.rosterId],
    }),
    foreignKey({
      columns: [t.rosterPlayerId, t.rosterId],
      foreignColumns: [rosterPlayers.id, rosterPlayers.rosterId],
    }),
  ],
);

export const matchStaff = pgTable(
  'match_staff',
  {
    id: id(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    capability: text('capability').notNull(),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => users.id),
    assignedAt: created(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    uniqueIndex('match_staff_active_uq')
      .on(t.matchId, t.userId, t.capability)
      .where(sql`${t.revokedAt} is null`),
    index('match_staff_user_idx').on(t.userId),
    check(
      'match_staff_capability_ck',
      sql`${t.capability} in ('host','spectate','broadcast','audit','verify','resolve_dispute')`,
    ),
  ],
);

export const matchOperations = pgTable(
  'match_operations',
  {
    id: id(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id),
    revision: integer('revision').notNull(),
    // Private encrypted operational payload. Public projections must never select it.
    encryptedRoomDetails: text('encrypted_room_details'),
    privateInstructions: text('private_instructions'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    reason: text('reason').notNull(),
  },
  (t) => [
    unique('match_operations_revision_uq').on(t.matchId, t.revision),
    check('operations_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const scheduleChanges = pgTable('schedule_changes', {
  id: id(),
  matchId: uuid('match_id')
    .notNull()
    .references(() => matches.id),
  previousSchedule: document('previous_schedule'),
  nextSchedule: document('next_schedule'),
  changedBy: uuid('changed_by')
    .notNull()
    .references(() => users.id),
  reason: text('reason').notNull(),
  createdAt: created(),
});

export const streamSessions = pgTable(
  'stream_sessions',
  {
    id: id(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id),
    broadcasterId: uuid('broadcaster_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    providerSessionId: text('provider_session_id'),
    publishingSecretRef: text('publishing_secret_ref'),
    playbackId: text('playback_id'),
    state: streamState('state').notNull().default('ready'),
    delaySeconds: integer('delay_seconds').notNull().default(0),
    startedAt: at('started_at'),
    endedAt: at('ended_at'),
    lastHeartbeatAt: at('last_heartbeat_at'),
    recordingRef: text('recording_ref'),
    recordingExpiresAt: at('recording_expires_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('stream_provider_session_uq').on(t.provider, t.providerSessionId),
    uniqueIndex('stream_match_active_uq')
      .on(t.matchId)
      .where(sql`${t.state} in ('ready','live','interrupted')`),
    check('stream_delay_ck', sql`${t.delaySeconds} >= 0`),
    check(
      'stream_dates_ck',
      sql`${t.endedAt} is null or (${t.startedAt} is not null and ${t.endedAt} >= ${t.startedAt})`,
    ),
  ],
);

export const resultRevisions = pgTable(
  'result_revisions',
  {
    id: id(),
    matchId: uuid('match_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    ruleVersionId: uuid('rule_version_id').notNull(),
    revision: integer('revision').notNull(),
    state: resultState('state').notNull().default('draft'),
    enteredBy: uuid('entered_by')
      .notNull()
      .references(() => users.id),
    observationBasis: text('observation_basis').notNull(),
    reason: text('reason').notNull(),
    verifiedBy: uuid('verified_by').references(() => users.id),
    verifiedAt: at('verified_at'),
    submittedAt: at('submitted_at'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    unique('result_match_revision_uq').on(t.matchId, t.revision),
    unique('result_id_match_uq').on(t.id, t.matchId),
    unique('result_id_tournament_uq').on(t.id, t.tournamentId),
    foreignKey({
      columns: [t.matchId, t.tournamentId],
      foreignColumns: [matches.id, matches.tournamentId],
    }),
    foreignKey({
      columns: [t.ruleVersionId, t.tournamentId],
      foreignColumns: [ruleVersions.id, ruleVersions.tournamentId],
    }),
    uniqueIndex('result_current_verified_uq')
      .on(t.matchId)
      .where(sql`${t.state} = 'verified'`),
    check(
      'result_verified_metadata_ck',
      sql`(${t.state} in ('verified','superseded') and ${t.verifiedBy} is not null and ${t.verifiedAt} is not null) or (${t.state} not in ('verified','superseded') and ${t.verifiedBy} is null and ${t.verifiedAt} is null)`,
    ),
    check('result_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const resultScores = pgTable(
  'result_scores',
  {
    id: id(),
    resultRevisionId: uuid('result_revision_id').notNull(),
    matchId: uuid('match_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    placement: integer('placement'),
    score: numeric('score', { precision: 20, scale: 6 }),
    points: numeric('points', { precision: 20, scale: 6 }),
    outcome: text('outcome').notNull(),
    metrics: document('metrics'),
  },
  (t) => [
    unique('score_result_participant_uq').on(
      t.resultRevisionId,
      t.participantId,
    ),
    uniqueIndex('score_result_placement_uq')
      .on(t.resultRevisionId, t.placement)
      .where(sql`${t.placement} is not null`),
    foreignKey({
      columns: [t.resultRevisionId, t.matchId],
      foreignColumns: [resultRevisions.id, resultRevisions.matchId],
    }),
    foreignKey({
      columns: [t.participantId, t.matchId],
      foreignColumns: [matchParticipants.id, matchParticipants.matchId],
    }),
    check(
      'score_placement_ck',
      sql`${t.placement} is null or ${t.placement} > 0`,
    ),
    check(
      'score_outcome_ck',
      sql`${t.outcome} in ('win','loss','draw','placed','forfeit','disqualified','cancelled')`,
    ),
  ],
);

// Connected fixtures accept signed finish events from a game host. Only the
// derived signing key (SHA-256 of the issued secret) is stored, never the secret.
export const gameResultSources = pgTable(
  'game_result_sources',
  {
    matchId: uuid('match_id').primaryKey(),
    tournamentId: uuid('tournament_id').notNull(),
    publisherId: uuid('publisher_id')
      .notNull()
      .references(() => users.id),
    signingKey: text('signing_key').notNull(),
    connected: boolean('connected').notNull().default(true),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      columns: [t.matchId, t.tournamentId],
      foreignColumns: [matches.id, matches.tournamentId],
    }),
    check(
      'game_source_signing_key_ck',
      sql`${t.signingKey} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const mediaObjects = pgTable('media_objects', {
  id: id(),
  storageKey: text('storage_key').notNull().unique(),
  uploadedBy: uuid('uploaded_by')
    .notNull()
    .references(() => users.id),
  contentType: text('content_type').notNull(),
  checksum: text('checksum').notNull(),
  retentionClass: text('retention_class').notNull(),
  expiresAt: at('expires_at'),
  deletedAt: at('deleted_at'),
  createdAt: created(),
});

export const auditMaterials = pgTable(
  'audit_materials',
  {
    id: id(),
    resultRevisionId: uuid('result_revision_id')
      .notNull()
      .references(() => resultRevisions.id),
    mediaObjectId: uuid('media_object_id').references(() => mediaObjects.id),
    writtenObservation: text('written_observation'),
    externalReference: text('external_reference'),
    attachedBy: uuid('attached_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
  },
  (t) => [
    check(
      'audit_material_basis_ck',
      sql`num_nonnulls(${t.mediaObjectId}, ${t.writtenObservation}, ${t.externalReference}) >= 1`,
    ),
  ],
);

export const disputes = pgTable(
  'disputes',
  {
    id: id(),
    matchId: uuid('match_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    resultRevisionId: uuid('result_revision_id'),
    raisedBy: uuid('raised_by')
      .notNull()
      .references(() => users.id),
    teamId: uuid('team_id').references(() => teams.id),
    assignedReviewerId: uuid('assigned_reviewer_id').references(() => users.id),
    state: text('state').notNull().default('open'),
    reason: text('reason').notNull(),
    deadlineAt: at('deadline_at').notNull(),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    foreignKey({
      columns: [t.matchId, t.tournamentId],
      foreignColumns: [matches.id, matches.tournamentId],
    }),
    foreignKey({
      columns: [t.resultRevisionId, t.matchId],
      foreignColumns: [resultRevisions.id, resultRevisions.matchId],
    }),
    check(
      'dispute_state_ck',
      sql`${t.state} in ('open','under_review','resolved','escalated','withdrawn')`,
    ),
    index('dispute_review_idx').on(t.tournamentId, t.state),
  ],
);

export const disputeRulings = pgTable(
  'dispute_rulings',
  {
    id: id(),
    disputeId: uuid('dispute_id')
      .notNull()
      .references(() => disputes.id),
    revision: integer('revision').notNull(),
    ruledBy: uuid('ruled_by')
      .notNull()
      .references(() => users.id),
    ruling: document('ruling'),
    downstreamImpact: document('downstream_impact'),
    reason: text('reason').notNull(),
    createdAt: created(),
  },
  (t) => [
    unique('dispute_ruling_revision_uq').on(t.disputeId, t.revision),
    check('ruling_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const progressionEvents = pgTable(
  'progression_events',
  {
    id: id(),
    tournamentId: uuid('tournament_id').notNull(),
    sourceResultId: uuid('source_result_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    destinationStageId: uuid('destination_stage_id'),
    state: progressionState('state').notNull(),
    effectKey: text('effect_key').notNull().unique(),
    supersededAt: at('superseded_at'),
    reason: text('reason').notNull(),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      columns: [t.sourceResultId, t.tournamentId],
      foreignColumns: [resultRevisions.id, resultRevisions.tournamentId],
    }),
    foreignKey({
      columns: [t.entryId, t.tournamentId],
      foreignColumns: [entries.id, entries.tournamentId],
    }),
    foreignKey({
      columns: [t.destinationStageId, t.tournamentId],
      foreignColumns: [stages.id, stages.tournamentId],
    }),
  ],
);

export const standingSnapshots = pgTable(
  'standing_snapshots',
  {
    id: id(),
    tournamentId: uuid('tournament_id')
      .notNull()
      .references(() => tournaments.id),
    stageId: uuid('stage_id'),
    ruleVersionId: uuid('rule_version_id').notNull(),
    revision: integer('revision').notNull(),
    final: boolean('final').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    publishedAt: at('published_at'),
    supersededAt: at('superseded_at'),
  },
  (t) => [
    unique('standings_tournament_revision_uq').on(t.tournamentId, t.revision),
    unique('standings_id_tournament_uq').on(t.id, t.tournamentId),
    foreignKey({
      columns: [t.stageId, t.tournamentId],
      foreignColumns: [stages.id, stages.tournamentId],
    }),
    foreignKey({
      columns: [t.ruleVersionId, t.tournamentId],
      foreignColumns: [ruleVersions.id, ruleVersions.tournamentId],
    }),
    uniqueIndex('standings_current_published_uq')
      .on(t.tournamentId)
      .where(sql`${t.publishedAt} is not null and ${t.supersededAt} is null`),
    check('standings_revision_ck', sql`${t.revision} > 0`),
  ],
);

export const standingSources = pgTable(
  'standing_sources',
  {
    id: id(),
    snapshotId: uuid('snapshot_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    resultRevisionId: uuid('result_revision_id').notNull(),
  },
  (t) => [
    unique('standings_source_uq').on(t.snapshotId, t.resultRevisionId),
    foreignKey({
      columns: [t.snapshotId, t.tournamentId],
      foreignColumns: [standingSnapshots.id, standingSnapshots.tournamentId],
    }),
    foreignKey({
      columns: [t.resultRevisionId, t.tournamentId],
      foreignColumns: [resultRevisions.id, resultRevisions.tournamentId],
    }),
  ],
);

export const standingRows = pgTable(
  'standing_rows',
  {
    id: id(),
    snapshotId: uuid('snapshot_id').notNull(),
    tournamentId: uuid('tournament_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    position: integer('position').notNull(),
    played: integer('played').notNull().default(0),
    wins: integer('wins'),
    losses: integer('losses'),
    points: numeric('points', { precision: 20, scale: 6 }),
    progression: progressionState('progression').notNull(),
    tiebreakValues: document('tiebreak_values'),
  },
  (t) => [
    unique('standing_entry_uq').on(t.snapshotId, t.entryId),
    foreignKey({
      columns: [t.snapshotId, t.tournamentId],
      foreignColumns: [standingSnapshots.id, standingSnapshots.tournamentId],
    }),
    foreignKey({
      columns: [t.entryId, t.tournamentId],
      foreignColumns: [entries.id, entries.tournamentId],
    }),
    check(
      'standing_counts_ck',
      sql`${t.position} > 0 and ${t.played} >= 0 and (${t.wins} is null or ${t.wins} between 0 and ${t.played}) and (${t.losses} is null or ${t.losses} between 0 and ${t.played})`,
    ),
  ],
);

export const achievementIssuers = pgTable(
  'achievement_issuers',
  {
    id: id(),
    tournamentId: uuid('tournament_id').notNull(),
    category: tournamentCategory('category').notNull(),
    nameSnapshot: text('name_snapshot').notNull(),
    signingKeyRef: text('signing_key_ref'),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id),
    approvedTypes: text('approved_types').array().notNull(),
    createdAt: created(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    unique('issuer_identity_uq').on(t.id, t.tournamentId, t.category),
    foreignKey({
      columns: [t.tournamentId, t.category],
      foreignColumns: [tournaments.id, tournaments.category],
    }),
  ],
);

export const achievements = pgTable(
  'achievements',
  {
    id: id(),
    tournamentId: uuid('tournament_id').notNull(),
    issuerId: uuid('issuer_id').notNull(),
    category: tournamentCategory('category').notNull(),
    userId: uuid('user_id').references(() => users.id),
    teamId: uuid('team_id').references(() => teams.id),
    type: text('type').notNull(),
    basisSnapshotId: uuid('basis_snapshot_id').notNull(),
    basis: document('basis'),
    awardKey: text('award_key').notNull().unique(),
    revokedAt: at('revoked_at'),
    correctionReason: text('correction_reason'),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      columns: [t.issuerId, t.tournamentId, t.category],
      foreignColumns: [
        achievementIssuers.id,
        achievementIssuers.tournamentId,
        achievementIssuers.category,
      ],
    }),
    foreignKey({
      columns: [t.basisSnapshotId, t.tournamentId],
      foreignColumns: [standingSnapshots.id, standingSnapshots.tournamentId],
    }),
    check(
      'achievement_recipient_ck',
      sql`num_nonnulls(${t.userId}, ${t.teamId}) = 1`,
    ),
    check(
      'official_champion_issuer_ck',
      sql`${t.type} <> 'official_championship' or ${t.category} = 'official'`,
    ),
    check(
      'achievement_revocation_ck',
      sql`${t.revokedAt} is null or ${t.correctionReason} is not null`,
    ),
  ],
);

export const publicationAttempts = pgTable(
  'publication_attempts',
  {
    id: id(),
    achievementId: uuid('achievement_id')
      .notNull()
      .references(() => achievements.id),
    operation: text('operation').notNull(),
    attempt: integer('attempt').notNull(),
    publicationKey: text('publication_key').notNull(),
    chainNamespace: text('chain_namespace').notNull(),
    chainReference: text('chain_reference').notNull(),
    transactionHash: text('transaction_hash'),
    providerRequestId: text('provider_request_id'),
    recordHash: text('record_hash').notNull(),
    state: jobState('state').notNull().default('pending'),
    lastErrorCode: text('last_error_code'),
    nextAttemptAt: at('next_attempt_at'),
    createdAt: created(),
  },
  (t) => [
    unique('publication_attempt_uq').on(t.publicationKey, t.attempt),
    unique('publication_transaction_uq').on(
      t.chainNamespace,
      t.chainReference,
      t.transactionHash,
    ),
    check(
      'publication_operation_ck',
      sql`${t.operation} in ('issue','correct','revoke')`,
    ),
    check('publication_attempt_ck', sql`${t.attempt} > 0`),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    gameId: uuid('game_id').references(() => games.id),
    teamId: uuid('team_id').references(() => teams.id),
    tournamentId: uuid('tournament_id').references(() => tournaments.id),
    type: text('type').notNull(),
    payload: document('payload'),
    essential: boolean('essential').notNull().default(false),
    dedupeKey: text('dedupe_key').notNull(),
    createdAt: created(),
    readAt: at('read_at'),
  },
  (t) => [
    unique('notification_recipient_dedupe_uq').on(t.userId, t.dedupeKey),
    index('notification_inbox_idx').on(t.userId, t.createdAt),
    index('notification_created_idx').on(t.createdAt),
  ],
);

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    channel: text('channel').notNull(),
    type: text('type').notNull(),
    enabled: boolean('enabled').notNull(),
    version: version(),
  },
  (t) => [unique('notification_preference_uq').on(t.userId, t.channel, t.type)],
);

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: id(),
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id),
    channel: text('channel').notNull(),
    state: jobState('state').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    providerMessageId: text('provider_message_id'),
    lastErrorCode: text('last_error_code'),
    nextAttemptAt: at('next_attempt_at'),
    deliveredAt: at('delivered_at'),
    createdAt: created(),
  },
  (t) => [
    unique('notification_delivery_channel_uq').on(t.notificationId, t.channel),
    check('delivery_attempts_ck', sql`${t.attempts} >= 0`),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    actorId: uuid('actor_id').references(() => users.id),
    actorKind: text('actor_kind').notNull(),
    tournamentId: uuid('tournament_id').references(() => tournaments.id),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    requestId: text('request_id').notNull(),
    reason: text('reason').notNull(),
    before: jsonb('before').$type<PolicyDocument>(),
    after: jsonb('after').$type<PolicyDocument>(),
    createdAt: created(),
  },
  (t) => [
    index('audit_resource_idx').on(t.resourceType, t.resourceId, t.createdAt),
    check(
      'audit_actor_ck',
      sql`(${t.actorKind} = 'user' and ${t.actorId} is not null) or (${t.actorKind} = 'system' and ${t.actorId} is null)`,
    ),
  ],
);

export const backgroundJobs = pgTable(
  'background_jobs',
  {
    id: id(),
    type: text('type').notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    payload: document('payload'),
    state: jobState('state').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    runAfter: at('run_after').defaultNow().notNull(),
    lockedBy: text('locked_by'),
    leaseExpiresAt: at('lease_expires_at'),
    lastErrorCode: text('last_error_code'),
    createdAt: created(),
    version: version(),
  },
  (t) => [
    index('job_claim_idx').on(t.state, t.runAfter),
    check('job_attempts_ck', sql`${t.attempts} >= 0 and ${t.maxAttempts} > 0`),
    check(
      'job_lease_ck',
      sql`(${t.lockedBy} is null) = (${t.leaseExpiresAt} is null)`,
    ),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: id(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    operation: text('operation').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    response: jsonb('response').$type<PolicyDocument>(),
    state: text('state').notNull().default('processing'),
    expiresAt: at('expires_at').notNull(),
    createdAt: created(),
  },
  (t) => [
    unique('idempotency_actor_operation_uq').on(t.actorId, t.operation, t.key),
    check(
      'idempotency_state_ck',
      sql`${t.state} in ('processing','completed','failed')`,
    ),
    check('idempotency_expiry_ck', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

export const retentionPolicies = pgTable(
  'retention_policies',
  {
    id: id(),
    recordClass: text('record_class').notNull(),
    revision: integer('revision').notNull(),
    retainDays: integer('retain_days'),
    legalBasis: text('legal_basis').notNull(),
    policy: document('policy'),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id),
    effectiveAt: at('effective_at').notNull(),
    createdAt: created(),
  },
  (t) => [
    unique('retention_policy_revision_uq').on(t.recordClass, t.revision),
    check(
      'retention_days_ck',
      sql`${t.retainDays} is null or ${t.retainDays} > 0`,
    ),
    check('retention_revision_ck', sql`${t.revision} > 0`),
  ],
);

// Verified-contact recovery reviews; never store OTPs or signing material.
export const privilegedRecoveries = pgTable(
  'privileged_recoveries',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    identityId: uuid('identity_id')
      .notNull()
      .references(() => authIdentities.id),
    publicKeyHash: text('public_key_hash').notNull(),
    approvedCredentials: jsonb('approved_credentials')
      .$type<{ id: string; publicKeyHash: string }[]>()
      .notNull(),
    challengeId: uuid('challenge_id')
      .notNull()
      .unique()
      .references(() => authChallenges.id),
    state: text('state').notNull().default('pending'),
    createdAt: created(),
    expiresAt: at('expires_at').notNull(),
    consumedAt: at('consumed_at'),
  },
  (t) => [
    check(
      'privileged_recovery_state_ck',
      sql`${t.state} in ('pending','approved','rejected','consumed')`,
    ),
  ],
);
export const recoveryApprovals = pgTable(
  'recovery_approvals',
  {
    id: id(),
    recoveryId: uuid('recovery_id')
      .notNull()
      .references(() => privilegedRecoveries.id),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => users.id),
    decision: text('decision').notNull(),
    reason: text('reason').notNull(),
    createdAt: created(),
  },
  (t) => [
    unique('recovery_reviewer_uq').on(t.recoveryId, t.reviewerId),
    check('recovery_decision_ck', sql`${t.decision} in ('approve','reject')`),
  ],
);

// Versioned player submissions and staff decisions survive handle changes.
export const playerProfileEvents = pgTable(
  'player_profile_events',
  {
    id: id(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => playerGameProfiles.id),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    action: text('action').notNull(),
    profileVersion: integer('profile_version').notNull(),
    handle: text('handle'),
    reason: text('reason').notNull(),
    createdAt: created(),
  },
  (t) => [
    unique('profile_event_version_uq').on(t.profileId, t.profileVersion),
    check(
      'profile_event_action_ck',
      sql`${t.action} in ('selected','handle_changed','confirmed','rejected')`,
    ),
    index('profile_event_recent_idx').on(t.profileId, t.createdAt),
  ],
);

export const teamEvents = pgTable(
  'team_events',
  {
    id: id(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    type: text('type').notNull(),
    summary: text('summary').notNull(),
    details: document('details'),
    createdAt: created(),
  },
  (t) => [index('team_events_recent_idx').on(t.teamId, t.createdAt)],
);

export const eligibilityCases = pgTable(
  'eligibility_cases',
  {
    id: id(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => entries.id),
    evaluationId: uuid('evaluation_id').references(
      () => eligibilityEvaluations.id,
    ),
    checkpoint: text('checkpoint').notNull(),
    state: text('state').notNull().default('open'),
    reason: text('reason').notNull(),
    createdAt: created(),
    updatedAt: at('updated_at').defaultNow().notNull(),
    resolvedAt: at('resolved_at'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolutionReason: text('resolution_reason'),
  },
  (t) => [
    uniqueIndex('eligibility_case_open_uq')
      .on(t.entryId, t.checkpoint)
      .where(sql`${t.state}='open'`),
    check('eligibility_case_state_ck', sql`${t.state} in ('open','resolved')`),
    check(
      'eligibility_case_resolution_ck',
      sql`(${t.state}='open' and ${t.resolvedAt} is null and ${t.resolvedBy} is null) or (${t.state}='resolved' and ${t.resolvedAt} is not null and ${t.resolvedBy} is not null and ${t.resolutionReason} is not null)`,
    ),
  ],
);

export const teamNameClaims = pgTable(
  'team_name_claims',
  {
    id: id(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    teamId: uuid('team_id').notNull(),
    normalisedName: text('normalised_name').notNull(),
    createdAt: created(),
  },
  (t) => [
    unique('team_name_claim_uq').on(t.gameId, t.normalisedName),
    foreignKey({
      columns: [t.teamId, t.gameId],
      foreignColumns: [teams.id, teams.gameId],
    }),
  ],
);

// Immutable fixture payout selections, authorised by the participating team owner.
export const fixturePayoutWallets = pgTable('fixture_payout_wallets', {
  participantId: uuid('participant_id')
    .primaryKey()
    .references(() => matchParticipants.id),
  walletAccountId: uuid('wallet_account_id')
    .notNull()
    .references(() => walletAccounts.id),
  selectedBy: uuid('selected_by')
    .notNull()
    .references(() => users.id),
  createdAt: created(),
});

// The array order is part of the on-chain payout commitment.
export const fixtureLineupPayouts = pgTable('fixture_lineup_payouts', {
  participantId: uuid('participant_id')
    .primaryKey()
    .references(() => matchParticipants.id),
  authority: text('authority').notNull().unique(),
  members: jsonb('members')
    .$type<{ wallet: string; name: string }[]>()
    .notNull(),
  createdAt: created(),
});

export const marketAutomation = pgTable(
  'market_automation',
  {
    tournamentId: uuid('tournament_id')
      .primaryKey()
      .references(() => tournaments.id),
    enabled: boolean('enabled').notNull(),
    leadHours: integer('lead_hours').notNull(),
    seed: integer('seed').notNull(),
    budget: integer('budget').notNull(),
    fundingIssue: text('funding_issue'),
  },
  (t) => [
    check(
      'market_automation_terms',
      sql`${t.leadHours} in (48,72) and ${t.seed}>0 and ${t.budget}>=${t.seed}`,
    ),
  ],
);

// Signed, public transaction bytes are saved before broadcast. Pending and
// funded rows both count against the lifetime tournament budget (whole Test USDC).
export const fixtureFunding = pgTable(
  'fixture_funding',
  {
    matchId: uuid('match_id')
      .primaryKey()
      .references(() => matches.id),
    tournamentId: uuid('tournament_id')
      .notNull()
      .references(() => marketAutomation.tournamentId),
    seed: integer('seed').notNull(),
    cutoff: bigint('cutoff_seconds', { mode: 'number' }).notNull(),
    transaction: text('signed_transaction'),
    lastHeight: integer('last_height').notNull(),
  },
  (t) => [index('fixture_funding_budget_idx').on(t.tournamentId)],
);

// The signed payment is committed before broadcast so a restarted worker can
// reconcile its exact signature, including after an ambiguous RPC response.
export const tournamentPrizePayments = pgTable(
  'tournament_prize_payments',
  {
    tournamentId: uuid('tournament_id')
      .primaryKey()
      .references(() => tournaments.id),
    status: text('status').notNull(),
    snapshotId: uuid('snapshot_id').references(() => standingSnapshots.id),
    recipients:
      jsonb('recipients').$type<
        { position: number; team: string; wallet: string }[]
      >(),
    signature: text('signature'),
    wire: text('wire'),
    lastHeight: integer('last_height'),
    amounts: jsonb('amounts').$type<string[]>(),
    reason: text('reason'),
  },
  (t) => [
    check(
      'prize_payment_status_ck',
      sql`${t.status} in ('waiting','signed','paid','review')`,
    ),
  ],
);

export const teamChatMessages = pgTable(
  'team_chat_messages',
  {
    id: integer('id').generatedAlwaysAsIdentity().primaryKey(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => teamMembers.id),
    clientId: uuid('client_id').notNull(),
    audience: uuid('audience').array().notNull(),
    body: text('body').notNull(),
    createdAt: at('created_at')
      .notNull()
      .default(sql`clock_timestamp()`),
    hiddenBy: uuid('hidden_by').references(() => users.id),
  },
  (t) => [
    unique('team_chat_retry_uq').on(t.membershipId, t.clientId),
    index('team_chat_history_idx').on(t.teamId, t.id),
    check(
      'team_chat_body_ck',
      sql`length(btrim(${t.body})) between 1 and 2000`,
    ),
  ],
);

export const teamChatReports = pgTable(
  'team_chat_reports',
  {
    id: id(),
    messageId: integer('message_id')
      .notNull()
      .references(() => teamChatMessages.id),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => users.id),
    createdAt: created(),
  },
  (t) => [unique('team_chat_report_uq').on(t.messageId, t.reporterId)],
);

export const waitlistSignups = pgTable(
  'waitlist_signups',
  {
    id: id(),
    email: text('email').notNull(),
    role: text('role').notNull(),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex('waitlist_signups_email_uq').on(sql`lower(${t.email})`),
    check(
      'waitlist_signups_role_ck',
      sql`${t.role} in ('player', 'organiser', 'fan', 'studio')`,
    ),
  ],
);
