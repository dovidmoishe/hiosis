import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as s from '../lib/db/schema';
import { migrationsFolder } from '../lib/db/paths';

const client = new PGlite();
const db = drizzle(client, { schema: s });
const future = new Date('2030-01-01T00:00:00Z');

before(async () => {
  await migrate(db, { migrationsFolder });
});
after(async () => {
  await client.close();
});

function sqlState(code: string) {
  return (error: unknown): boolean => {
    const failure = error as { code?: string; cause?: { code?: string } };
    return failure.code === code || failure.cause?.code === code;
  };
}

async function fixture() {
  const [owner] = await db
    .insert(s.users)
    .values({ displayName: 'Owner' })
    .returning();
  const [verifier] = await db
    .insert(s.users)
    .values({ displayName: 'Verifier' })
    .returning();
  const [game] = await db
    .insert(s.games)
    .values({
      slug: randomUUID(),
      name: 'Local test metadata',
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      requiredActiveMembers: 1,
      policy: {},
    })
    .returning();
  const [team] = await db
    .insert(s.teams)
    .values({
      ownerId: owner.id,
      gameId: game.id,
      name: 'Example team',
      normalisedName: 'example team',
    })
    .returning();
  const [member] = await db
    .insert(s.teamMembers)
    .values({ userId: owner.id, teamId: team.id, gameId: game.id })
    .returning();
  const [tournament] = await db
    .insert(s.tournaments)
    .values({
      gameId: game.id,
      ownerId: owner.id,
      category: 'official',
      name: 'Test event',
      description: 'Local test',
      slug: randomUUID(),
      capacity: 2,
      registrationOpensAt: new Date('2029-01-01Z'),
      registrationClosesAt: new Date('2029-02-01Z'),
      participantLockAt: new Date('2029-02-02Z'),
      startsAt: future,
    })
    .returning();
  const [policy] = await db
    .insert(s.eligibilityPolicies)
    .values({
      gameId: game.id,
      tournamentId: tournament.id,
      revision: 1,
      requirements: {},
      createdBy: owner.id,
    })
    .returning();
  const [rule] = await db
    .insert(s.ruleVersions)
    .values({
      tournamentId: tournament.id,
      gameId: game.id,
      eligibilityPolicyId: policy.id,
      revision: 1,
      format: 'single_elimination',
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      rules: {},
      createdBy: owner.id,
      changeReason: 'Initial rules',
    })
    .returning();
  const [evaluation] = await db
    .insert(s.eligibilityEvaluations)
    .values({
      policyId: policy.id,
      teamId: team.id,
      checkpoint: 'application',
      eligible: true,
      progress: {},
    })
    .returning();
  const applicationValues = {
    tournamentId: tournament.id,
    gameId: game.id,
    teamId: team.id,
    ruleVersionId: rule.id,
    appliedBy: owner.id,
    evaluationId: evaluation.id,
  };
  const [application] = await db
    .insert(s.applications)
    .values(applicationValues)
    .returning();
  const [entry] = await db
    .insert(s.entries)
    .values({
      applicationId: application.id,
      tournamentId: tournament.id,
      teamId: team.id,
      gameId: game.id,
      acceptedBy: owner.id,
    })
    .returning();
  const [roster] = await db
    .insert(s.rosterSnapshots)
    .values({
      entryId: entry.id,
      teamId: team.id,
      tournamentId: tournament.id,
      ruleVersionId: rule.id,
      revision: 1,
      createdBy: owner.id,
      reason: 'Initial roster',
    })
    .returning();
  const [player] = await db
    .insert(s.rosterPlayers)
    .values({
      rosterId: roster.id,
      teamId: team.id,
      membershipId: member.id,
      userId: owner.id,
      displayNameSnapshot: owner.displayName,
    })
    .returning();
  const [stage] = await db
    .insert(s.stages)
    .values({
      tournamentId: tournament.id,
      ruleVersionId: rule.id,
      ordinal: 1,
      name: 'Final',
      format: 'single_elimination',
      configuration: {},
    })
    .returning();
  const [match] = await db
    .insert(s.matches)
    .values({ tournamentId: tournament.id, stageId: stage.id, ordinal: 1 })
    .returning();
  const [participant] = await db
    .insert(s.matchParticipants)
    .values({
      matchId: match.id,
      tournamentId: tournament.id,
      entryId: entry.id,
      rosterId: roster.id,
      position: 1,
    })
    .returning();
  return {
    owner,
    verifier,
    game,
    team,
    member,
    tournament,
    policy,
    rule,
    evaluation,
    application,
    applicationValues,
    entry,
    roster,
    player,
    stage,
    match,
    participant,
  };
}

void test('generated migrations apply to an empty PostgreSQL engine and can be rerun', async () => {
  await migrate(db, { migrationsFolder });
  const tables = await db.execute<{ count: number }>(
    sql`select count(*)::int as count from information_schema.tables where table_schema = 'public'`,
  );
  assert.ok(tables.rows[0].count >= 60);
});

void test('one active membership per player/title; leaving preserves history and allows another team', async () => {
  const f = await fixture();
  const [other] = await db
    .insert(s.teams)
    .values({
      gameId: f.game.id,
      ownerId: f.owner.id,
      name: 'Other',
      normalisedName: 'other',
    })
    .returning();
  await assert.rejects(
    db
      .insert(s.teamMembers)
      .values({ teamId: other.id, gameId: f.game.id, userId: f.owner.id }),
    sqlState('23505'),
  );
  await db
    .update(s.teamMembers)
    .set({ leftAt: new Date(), leaveReason: 'Transfer' })
    .where(eq(s.teamMembers.id, f.member.id));
  await db
    .insert(s.teamMembers)
    .values({ teamId: other.id, gameId: f.game.id, userId: f.owner.id });
  assert.equal(
    (
      await db
        .select()
        .from(s.rosterPlayers)
        .where(eq(s.rosterPlayers.id, f.player.id))
    )[0].membershipId,
    f.member.id,
  );
});

void test('a team cannot be submitted under a different title', async () => {
  const a = await fixture();
  const b = await fixture();
  await assert.rejects(
    db
      .insert(s.applications)
      .values({ ...a.applicationValues, teamId: b.team.id }),
    sqlState('23503'),
  );
});

void test('duplicate tournament applications and accepted entries are rejected', async () => {
  const f = await fixture();
  await assert.rejects(
    db.insert(s.applications).values(f.applicationValues),
    sqlState('23505'),
  );
  await assert.rejects(
    db.insert(s.entries).values({
      applicationId: f.application.id,
      tournamentId: f.tournament.id,
      teamId: f.team.id,
      gameId: f.game.id,
      acceptedBy: f.owner.id,
    }),
    sqlState('23505'),
  );
});

void test('admission dates and roster ranges cannot be inverted', async () => {
  const f = await fixture();
  await assert.rejects(
    db
      .update(s.tournaments)
      .set({ registrationClosesAt: new Date('2028-01-01Z') })
      .where(eq(s.tournaments.id, f.tournament.id)),
    sqlState('23514'),
  );
  await assert.rejects(
    db.update(s.games).set({ rosterMax: 0 }).where(eq(s.games.id, f.game.id)),
    sqlState('23514'),
  );
});

void test('scoped grants require exactly one scope and do not duplicate active authority', async () => {
  const f = await fixture();
  const values = {
    userId: f.verifier.id,
    capability: 'verify_result',
    tournamentId: f.tournament.id,
    grantedBy: f.owner.id,
  };
  await db.insert(s.permissionGrants).values(values);
  await assert.rejects(
    db.insert(s.permissionGrants).values(values),
    sqlState('23505'),
  );
  await assert.rejects(
    db.insert(s.permissionGrants).values({ ...values, platformScope: true }),
    sqlState('23514'),
  );
});

void test('cross-tournament participants and scores cannot be attached to a match', async () => {
  const a = await fixture();
  const b = await fixture();
  await assert.rejects(
    db.insert(s.matchParticipants).values({
      matchId: a.match.id,
      tournamentId: a.tournament.id,
      entryId: b.entry.id,
      rosterId: b.roster.id,
      position: 2,
    }),
    sqlState('23503'),
  );
  const [result] = await db
    .insert(s.resultRevisions)
    .values({
      matchId: a.match.id,
      tournamentId: a.tournament.id,
      ruleVersionId: a.rule.id,
      revision: 1,
      enteredBy: a.owner.id,
      observationBasis: 'Staff observation',
      reason: 'Initial',
    })
    .returning();
  await assert.rejects(
    db.insert(s.resultScores).values({
      resultRevisionId: result.id,
      matchId: a.match.id,
      participantId: b.participant.id,
      outcome: 'win',
      metrics: {},
    }),
    sqlState('23503'),
  );
});

void test('stream interruption leaves match/result state untouched and only one session is active', async () => {
  const f = await fixture();
  const values = {
    matchId: f.match.id,
    broadcasterId: f.owner.id,
    provider: 'local-test',
  };
  const [stream] = await db.insert(s.streamSessions).values(values).returning();
  await assert.rejects(
    db.insert(s.streamSessions).values(values),
    sqlState('23505'),
  );
  await db
    .update(s.streamSessions)
    .set({ state: 'interrupted' })
    .where(eq(s.streamSessions.id, stream.id));
  assert.equal(
    (await db.select().from(s.matches).where(eq(s.matches.id, f.match.id)))[0]
      .state,
    'scheduled',
  );
  assert.equal(
    (
      await db
        .select()
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.matchId, f.match.id))
    ).length,
    0,
  );
});

void test('verification requires provenance; replacement preserves the prior result revision', async () => {
  const f = await fixture();
  const values = {
    matchId: f.match.id,
    tournamentId: f.tournament.id,
    ruleVersionId: f.rule.id,
    enteredBy: f.owner.id,
    observationBasis: 'Staff observation',
    reason: 'Initial',
  };
  await assert.rejects(
    db
      .insert(s.resultRevisions)
      .values({ ...values, revision: 1, state: 'verified' }),
    sqlState('23514'),
  );
  const [first] = await db
    .insert(s.resultRevisions)
    .values({
      ...values,
      revision: 1,
      state: 'verified',
      verifiedBy: f.verifier.id,
      verifiedAt: new Date(),
    })
    .returning();
  await assert.rejects(
    db.insert(s.resultRevisions).values({
      ...values,
      revision: 2,
      state: 'verified',
      verifiedBy: f.verifier.id,
      verifiedAt: new Date(),
    }),
    sqlState('23505'),
  );
  await db.transaction(async (tx) => {
    await tx
      .update(s.resultRevisions)
      .set({ state: 'superseded' })
      .where(eq(s.resultRevisions.id, first.id));
    await tx.insert(s.resultRevisions).values({
      ...values,
      revision: 2,
      reason: 'Audited correction',
      state: 'verified',
      verifiedBy: f.verifier.id,
      verifiedAt: new Date(),
    });
  });
  const results = await db
    .select()
    .from(s.resultRevisions)
    .where(eq(s.resultRevisions.matchId, f.match.id));
  assert.equal(results.length, 2);
  assert.equal(results.filter((row) => row.state === 'verified').length, 1);
});

void test('failed correction transaction rolls back the verified revision', async () => {
  const f = await fixture();
  const [result] = await db
    .insert(s.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      enteredBy: f.owner.id,
      observationBasis: 'Observed',
      reason: 'Initial',
      state: 'verified',
      verifiedBy: f.verifier.id,
      verifiedAt: new Date(),
    })
    .returning();
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx
        .update(s.resultRevisions)
        .set({ state: 'superseded' })
        .where(eq(s.resultRevisions.id, result.id));
      throw new Error('Simulated downstream validation failure');
    }),
  );
  assert.equal(
    (
      await db
        .select()
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.id, result.id))
    )[0].state,
    'verified',
  );
});

void test('community issuer cannot impersonate an official championship', async () => {
  const f = await fixture();
  await db
    .update(s.tournaments)
    .set({ category: 'community' })
    .where(eq(s.tournaments.id, f.tournament.id));
  await assert.rejects(
    db.insert(s.achievementIssuers).values({
      tournamentId: f.tournament.id,
      category: 'official',
      nameSnapshot: 'Fake official issuer',
      approvedBy: f.owner.id,
      approvedTypes: ['official_championship'],
    }),
    sqlState('23503'),
  );
  const [issuer] = await db
    .insert(s.achievementIssuers)
    .values({
      tournamentId: f.tournament.id,
      category: 'community',
      nameSnapshot: 'Community issuer',
      approvedBy: f.owner.id,
      approvedTypes: ['placement'],
    })
    .returning();
  const [snapshot] = await db
    .insert(s.standingSnapshots)
    .values({
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      createdBy: f.owner.id,
    })
    .returning();
  await assert.rejects(
    db.insert(s.achievements).values({
      tournamentId: f.tournament.id,
      issuerId: issuer.id,
      category: 'community',
      teamId: f.team.id,
      type: 'official_championship',
      basisSnapshotId: snapshot.id,
      basis: {},
      awardKey: randomUUID(),
    }),
    sqlState('23514'),
  );
});

void test('history survives registry release and prevents destructive team deletion', async () => {
  const f = await fixture();
  const [allocation] = await db
    .insert(s.registryAllocations)
    .values({ gameId: f.game.id, teamId: f.team.id })
    .returning();
  await db
    .update(s.registryAllocations)
    .set({ releasedAt: new Date(), releaseReason: 'Inactive' })
    .where(eq(s.registryAllocations.id, allocation.id));
  await db
    .update(s.teams)
    .set({ state: 'inactive' })
    .where(eq(s.teams.id, f.team.id));
  assert.equal(
    (await db.select().from(s.entries).where(eq(s.entries.id, f.entry.id)))
      .length,
    1,
  );
  await assert.rejects(
    db.delete(s.teams).where(eq(s.teams.id, f.team.id)),
    sqlState('23503'),
  );
});

void test('normalised names enforce case and whitespace uniqueness within a title', async () => {
  const f = await fixture();
  await assert.rejects(
    db.insert(s.teams).values({
      gameId: f.game.id,
      ownerId: f.owner.id,
      name: '  EXAMPLE   TEAM  ',
      normalisedName: 'example team',
    }),
    sqlState('23505'),
  );
  await assert.rejects(
    db.insert(s.teams).values({
      gameId: f.game.id,
      ownerId: f.owner.id,
      name: 'Another Team',
      normalisedName: 'bypass-name',
    }),
    sqlState('23514'),
  );
});

void test('the same player can join independent teams in different title categories', async () => {
  const a = await fixture();
  const b = await fixture();
  await db
    .insert(s.teamMembers)
    .values({ teamId: b.team.id, gameId: b.game.id, userId: a.owner.id });
  assert.equal(
    (
      await db
        .select()
        .from(s.teamMembers)
        .where(eq(s.teamMembers.userId, a.owner.id))
    ).length,
    2,
  );
});
