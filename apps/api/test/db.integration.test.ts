import { TeamChatService } from '../src/teams/team-chat';
import { AccessService } from '../src/access/access.service';
import {
  OpeningWorker,
  openingTerms,
  openingNotice,
} from '../src/markets/opening-worker';
import { settlementResult } from '../src/markets/settlement-result';
import { fundingTransaction } from '../src/markets/opening-chain';
import {
  PrizePaymentWorker,
  prizeStandings,
  prizeRecipients,
  prizeTieNeedsReview,
} from '../src/markets/prize-payments';
import { MarketClient, ata, type MarketBinding } from '../src/markets/client';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { MarketsService } from '../src/markets/markets.service';
import type { DatabaseService } from '../lib/db/database.service';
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

void test('fixture payout bindings require a published draw, team owner and verified wallet', async () => {
  const f = await fixture();
  const service = new MarketsService({ db } as unknown as DatabaseService);
  const [w] = await db
    .insert(s.wallets)
    .values({
      userId: f.owner.id,
      turnkeyOrganisationId: randomUUID(),
      provisioningKey: randomUUID(),
      state: 'ready',
    })
    .returning();
  const [account, alternate] = await db
    .insert(s.walletAccounts)
    .values(
      [
        '11111111111111111111111111111111',
        'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      ].map((address) => ({
        walletId: w.id,
        chainNamespace: 'solana',
        chainReference: 'devnet',
        address,
      })),
    )
    .returning();
  const select = (user: string, accountId = account.id) =>
    service.selectWallet(f.match.id, f.team.id, accountId, user);
  await assert.rejects(
    service.position(f.match.id, f.verifier.id, account.id),
    /Ready Devnet wallet required/,
  );
  await assert.rejects(select(f.owner.id), /participant not found/);
  await db
    .update(s.games)
    .set({
      publishedAt: new Date(),
      policy: {
        catalogueVersion: 1,
        formats: ['single_elimination'],
        substitutes: 1,
      },
    })
    .where(eq(s.games.id, f.game.id));
  await db
    .update(s.tournaments)
    .set({ state: 'published', publishedAt: new Date() })
    .where(eq(s.tournaments.id, f.tournament.id));
  const [draw] = await db
    .insert(s.drawRevisions)
    .values({
      stageId: f.stage.id,
      tournamentId: f.tournament.id,
      revision: 1,
      method: 'manual',
      reason: 'Published pairings',
      inputs: {},
      createdBy: f.owner.id,
      publishedAt: new Date(),
    })
    .returning();
  await db.insert(s.drawSlots).values({
    drawRevisionId: draw.id,
    stageId: f.stage.id,
    tournamentId: f.tournament.id,
    matchId: f.match.id,
    position: 1,
    entryId: f.entry.id,
  });
  await assert.rejects(select(f.verifier.id), /Team owner required/);
  await assert.rejects(select(f.owner.id, randomUUID()), /ready Devnet wallet/);
  await db
    .update(s.matches)
    .set({ scheduledAt: future })
    .where(eq(s.matches.id, f.match.id));
  await assert.rejects(select(f.owner.id), /locked lineup/);
  await db
    .update(s.rosterSnapshots)
    .set({ lockedAt: new Date() })
    .where(eq(s.rosterSnapshots.id, f.roster.id));
  await db.insert(s.matchLineups).values({
    participantId: f.participant.id,
    rosterId: f.roster.id,
    rosterPlayerId: f.player.id,
  });
  const settings = {
    MARKET_RPC_URL: 'http://127.0.0.1:8899',
    MARKET_PROGRAM_ID: '11111111111111111111111111111111',
    MARKET_CREATOR: '11111111111111111111111111111111',
    MARKET_TEST_USDC_MINT: '11111111111111111111111111111111',
  };
  const original = Object.fromEntries(
    Object.keys(settings).map((key) => [key, process.env[key]]),
  );
  try {
    Object.assign(process.env, settings);
    const saved = await select(f.owner.id);
    assert.notEqual(saved.address, account.address);
    assert.deepEqual(await select(f.owner.id, alternate.id), saved);
    const [snapshot] = await db
      .select()
      .from(s.fixtureLineupPayouts)
      .where(eq(s.fixtureLineupPayouts.participantId, f.participant.id));
    assert.equal(snapshot.members.length, 1);
    assert.equal(snapshot.members[0].name, f.owner.displayName);
    assert.equal(snapshot.authority, saved.address);
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

void test('automatic opening follows the fixture clock and recovers the signed funding reservation', async () => {
  const f = await fixture();
  const database = { db } as unknown as DatabaseService;
  const markets = new MarketsService(database);
  const id = f.match.id,
    tournament = f.tournament.id;
  const prepareCalls: string[] = [],
    sent: string[] = [];
  const creator = Keypair.generate(),
    reviewer = Keypair.generate(),
    key = () => Keypair.generate().publicKey;
  const chain = new MarketClient(
    new Connection('http://localhost:8899'),
    key(),
    creator.publicKey,
    key(),
  );
  let height = 10,
    finalized = false,
    short = false;
  const ledger = {
    observe: (match: string) =>
      Promise.resolve({ height, exists: finalized && match === id }),
    prepare: (binding: MarketBinding, cutoff: number, seed: number) => {
      if (short)
        return Promise.resolve({
          issue: 'Waiting for treasury Test USDC',
        } as const);
      prepareCalls.push(binding.fixture);
      const outcomes = [Keypair.generate(), Keypair.generate()];
      const tx = fundingTransaction(
        chain,
        binding,
        reviewer.publicKey,
        cutoff,
        seed,
        1500000,
        outcomes,
      );
      tx.recentBlockhash = key().toBase58();
      tx.sign(creator, ...outcomes);
      return Promise.resolve({
        bytes: tx.serialize().toString('base64'),
        height: height + 5,
      });
    },
    broadcast: (bytes: string) => {
      assert.ok(
        Transaction.from(Buffer.from(bytes, 'base64')).verifySignatures(),
      );
      sent.push(bytes);
      return Promise.resolve();
    },
  };
  const tick = () => new OpeningWorker(database, markets, ledger).tick();
  await db
    .update(s.games)
    .set({
      publishedAt: new Date(),
      policy: {
        catalogueVersion: 1,
        formats: ['single_elimination'],
        substitutes: 1,
      },
    })
    .where(eq(s.games.id, f.game.id));
  await db
    .update(s.tournaments)
    .set({ state: 'published', publishedAt: new Date() })
    .where(eq(s.tournaments.id, tournament));
  await db
    .update(s.stages)
    .set({ state: 'published' })
    .where(eq(s.stages.id, f.stage.id));
  const [draw] = await db
    .insert(s.drawRevisions)
    .values({
      stageId: f.stage.id,
      tournamentId: tournament,
      revision: 1,
      method: 'manual',
      reason: 'Test draw',
      inputs: {},
      createdBy: f.owner.id,
      publishedAt: new Date(),
    })
    .returning();
  const slot = (matchId: string) =>
    db.insert(s.drawSlots).values({
      drawRevisionId: draw.id,
      stageId: f.stage.id,
      tournamentId: tournament,
      matchId,
      position: 1,
      entryId: f.entry.id,
    });
  await slot(id);
  const when = (hours: number) => new Date(Date.now() + hours * 3600000);
  await db
    .update(s.matches)
    .set({ scheduledAt: when(71) })
    .where(eq(s.matches.id, id));
  await db.insert(s.marketAutomation).values({
    tournamentId: tournament,
    enabled: true,
    leadHours: 48,
    seed: 10,
    budget: 10,
  });
  const notice = async (match = id) =>
    openingNotice(await openingTerms(database.db, match))?.message;
  assert.equal(await notice(), 'Scheduled to open');
  await tick();
  await db
    .update(s.marketAutomation)
    .set({ leadHours: 72 })
    .where(eq(s.marketAutomation.tournamentId, tournament));
  assert.equal(await notice(), 'Waiting for both opponents');
  const [opponent] = await db
    .insert(s.teams)
    .values({
      ownerId: f.verifier.id,
      gameId: f.game.id,
      name: 'Opponent',
      normalisedName: 'opponent',
    })
    .returning();
  const [application] = await db
    .insert(s.applications)
    .values({ ...f.applicationValues, teamId: opponent.id })
    .returning();
  const [entry] = await db
    .insert(s.entries)
    .values({
      tournamentId: tournament,
      gameId: f.game.id,
      teamId: opponent.id,
      applicationId: application.id,
      acceptedBy: f.verifier.id,
    })
    .returning();
  const [roster] = await db
    .insert(s.rosterSnapshots)
    .values({
      entryId: entry.id,
      teamId: opponent.id,
      tournamentId: tournament,
      ruleVersionId: f.rule.id,
      revision: 1,
      createdBy: f.verifier.id,
      reason: 'Locked roster',
      lockedAt: new Date(),
    })
    .returning();
  const opponentSlot = (matchId: string) =>
    db
      .insert(s.matchParticipants)
      .values({
        matchId,
        tournamentId: tournament,
        position: 2,
        entryId: entry.id,
        rosterId: roster.id,
      })
      .returning();
  const [second] = await opponentSlot(id);
  assert.equal(await notice(), 'Waiting for locked lineups and player wallets');
  await tick();
  assert.deepEqual(prepareCalls, []);
  const lock = (participantId: string) =>
    db.insert(s.fixtureLineupPayouts).values({
      participantId,
      authority: key().toBase58(),
      members: [{ name: 'Player', wallet: key().toBase58() }],
    });
  await lock(f.participant.id);
  await lock(second.id);
  short = true;
  await tick();
  assert.equal(await notice(), 'Waiting for treasury Test USDC');
  short = false;
  await tick();
  assert.deepEqual(prepareCalls, [id]);
  assert.equal(sent.length, 1);
  await tick();
  assert.equal(sent[1], sent[0]);
  // A postponement invalidates the pending terms. The reservation survives
  // until the old signature can no longer land, including across restarts.
  await db
    .update(s.matches)
    .set({ scheduledAt: when(90) })
    .where(eq(s.matches.id, id));
  await tick();
  assert.equal(sent.length, 2);
  height += 6;
  await tick();
  assert.equal((await db.select().from(s.fixtureFunding)).length, 0);
  await db
    .update(s.matches)
    .set({ scheduledAt: when(20) })
    .where(eq(s.matches.id, id));
  const [rival] = await db
    .insert(s.matches)
    .values({
      stageId: f.stage.id,
      tournamentId: tournament,
      ordinal: 2,
      scheduledAt: when(22),
    })
    .returning();
  await slot(rival.id);
  const [firstRival] = await db
    .insert(s.matchParticipants)
    .values({
      matchId: rival.id,
      tournamentId: tournament,
      position: 1,
      entryId: f.entry.id,
      rosterId: f.roster.id,
    })
    .returning();
  const [secondRival] = await opponentSlot(rival.id);
  await lock(firstRival.id);
  await lock(secondRival.id);
  await Promise.all([tick(), tick()]);
  assert.deepEqual(prepareCalls, [id, id]);
  assert.equal(await notice(rival.id), 'Waiting for tournament funding');
  finalized = true;
  await tick();
  const [funded] = await db.select().from(s.fixtureFunding);
  assert.equal(funded.transaction, null);
  assert.equal(funded.seed, 10);
  assert.equal(funded.matchId, id);
  await tick();
  assert.deepEqual(prepareCalls, [id, id]);
});

for (const size of [2, 5])
  void test(`standings payout for ${size} teams waits for verified ranks and recovers after restart`, () =>
    verifyPrizePayout(size));

async function verifyPrizePayout(size: number) {
  const expectedAmounts =
    size === 2 ? ['6156', '3846'] : ['4002', '2500', '1750', '1000', '750'];
  const database = { db } as unknown as DatabaseService,
    f = await fixture(),
    tournament = f.tournament.id;
  const creator = Keypair.generate(),
    reviewer = Keypair.generate(),
    key = () => Keypair.generate().publicKey;
  const rpc = new Connection('http://localhost:8899'),
    chain = new MarketClient(rpc, key(), creator.publicKey, key());
  const [pool, bump] = chain.addresses(f.match.id, tournament).pool,
    vault = ata(pool, chain.collateral);
  const workers = () =>
    new PrizePaymentWorker(database, chain, creator, reviewer);
  const [snapshot] = await db
    .insert(s.standingSnapshots)
    .values({
      tournamentId: tournament,
      ruleVersionId: f.rule.id,
      revision: 1,
      final: true,
      publishedAt: new Date(),
      createdBy: f.verifier.id,
    })
    .returning();
  const [result] = await db
    .insert(s.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: tournament,
      ruleVersionId: f.rule.id,
      revision: 1,
      state: 'verified',
      reason: 'Test final',
      enteredBy: f.owner.id,
      observationBasis: 'Observed',
      verifiedBy: f.verifier.id,
      verifiedAt: new Date(),
    })
    .returning();
  await db.insert(s.standingSources).values({
    snapshotId: snapshot.id,
    tournamentId: tournament,
    resultRevisionId: result.id,
  });
  await db
    .update(s.tournaments)
    .set({ state: 'completed' })
    .where(eq(s.tournaments.id, tournament));
  await db.insert(s.marketAutomation).values({
    tournamentId: tournament,
    enabled: true,
    leadHours: 72,
    seed: 10,
    budget: 10,
  });
  await db.insert(s.fixtureFunding).values({
    matchId: f.match.id,
    tournamentId: tournament,
    seed: 10,
    cutoff: 123,
    lastHeight: 9,
  });
  function hold(value: unknown) {
    assert.equal(typeof value, 'string');
    return value as string;
  }
  const eligibility = () => prizeStandings(database.db, tournament);
  assert.match(hold(await eligibility()), /appeal/);
  await db
    .update(s.resultRevisions)
    .set({ verifiedAt: new Date(Date.now() - 3600000) })
    .where(eq(s.resultRevisions.id, result.id));
  assert.match(hold(await eligibility()), /ranked teams/);
  const owners: PublicKey[] = [];
  for (let position = 1; position <= size; position++) {
    const [owner] =
      position === 1
        ? [f.owner]
        : await db
            .insert(s.users)
            .values({ displayName: 'Captain ' + position })
            .returning();
    const [team] =
      position === 1
        ? [f.team]
        : await db
            .insert(s.teams)
            .values({
              gameId: f.game.id,
              ownerId: owner.id,
              name: 'Rank ' + position,
              normalisedName: 'rank ' + position,
            })
            .returning();
    const [app] =
      position === 1
        ? [f.application]
        : await db
            .insert(s.applications)
            .values({ ...f.applicationValues, teamId: team.id })
            .returning();
    const [entry] =
      position === 1
        ? [f.entry]
        : await db
            .insert(s.entries)
            .values({
              tournamentId: tournament,
              teamId: team.id,
              gameId: f.game.id,
              acceptedBy: f.owner.id,
              applicationId: app.id,
            })
            .returning();
    if (position === 2)
      assert.match(hold(await eligibility()), /complete final placements/);
    await db.insert(s.standingRows).values({
      snapshotId: snapshot.id,
      tournamentId: tournament,
      entryId: entry.id,
      position,
      played: 1,
      points: '1',
      progression: 'pending',
      tiebreakValues: {},
    });
    if (position === size)
      assert.match(hold(await eligibility()), /wallets required/);
    const [wallet] = await db
      .insert(s.wallets)
      .values({
        userId: owner.id,
        turnkeyOrganisationId: randomUUID(),
        provisioningKey: randomUUID(),
        state: 'ready',
      })
      .returning();
    owners.push(key());
    await db.insert(s.walletAccounts).values({
      walletId: wallet.id,
      chainNamespace: 'solana',
      chainReference: 'devnet',
      address: owners[position - 1].toBase58(),
    });
  }
  const rank = await eligibility();
  assert(typeof rank !== 'string');
  assert.match(
    hold(
      prizeRecipients([...rank.recipients, { ...rank.recipients[size - 1] }]),
    ),
    /placements/,
  );
  assert.match(
    hold(
      prizeRecipients(
        rank.recipients.map((r) => ({ ...r, wallet: owners[0].toBase58() })),
      ),
    ),
    /distinct/i,
  );
  const tied = rank.recipients.map((r, i) => ({
    ...r,
    position: i === 3 ? 3 : r.position,
  }));
  assert.deepEqual(prizeRecipients(tied), tied);
  assert.equal(
    prizeTieNeedsReview(tied, [2000, 2000, 2000, 2000, 2000]),
    false,
  );
  assert.equal(
    prizeTieNeedsReview(tied, [4000, 2500, 1750, 1000, 750]),
    size === 5,
  );
  let paid = false,
    pending = true,
    broadcasts = 0;
  const data = () => {
    const tail = Buffer.alloc(44);
    [4000, 2500, 1750, 1000, 750].forEach((n, i) =>
      tail.writeUInt16LE(n, i * 2),
    );
    tail[10] = bump;
    tail.writeBigUInt64LE(pending ? 1n : 0n, 11);
    tail[27] = Number(paid);
    if (paid)
      Buffer.from(snapshot.id.replaceAll('-', ''), 'hex').copy(tail, 28);
    return Buffer.concat([
      Buffer.from([80]),
      Buffer.from(tournament.replaceAll('-', ''), 'hex'),
      creator.publicKey.toBuffer(),
      reviewer.publicKey.toBuffer(),
      chain.collateral.toBuffer(),
      vault.toBuffer(),
      tail,
    ]);
  };
  const addresses = [vault, ...owners.map((o) => ata(o, chain.collateral))];
  const token = (amount: string, accountIndex: number) => ({
    accountIndex,
    mint: chain.collateral.toBase58(),
    uiTokenAmount: { amount },
  });
  Object.assign(rpc, {
    getEpochInfo: () => Promise.resolve({ absoluteSlot: 30, blockHeight: 30 }),
    getAccountInfo: () =>
      Promise.resolve({ owner: chain.program, data: data() }),
    getLatestBlockhash: () =>
      Promise.resolve({
        blockhash: key().toBase58(),
        lastValidBlockHeight: 100,
      }),
    getTokenAccountBalance: () =>
      Promise.resolve({ value: { amount: '10002' } }),
    sendRawTransaction: (raw: Buffer) => {
      assert(Transaction.from(raw).verifySignatures());
      broadcasts++;
      paid = true;
      return Promise.resolve();
    },
    getParsedTransaction: () =>
      Promise.resolve({
        transaction: {
          message: { accountKeys: addresses.map((pubkey) => ({ pubkey })) },
        },
        meta: {
          err: null,
          preTokenBalances: [token('10002', 0)],
          postTokenBalances: ['0', ...expectedAmounts].map(token),
        },
      }),
  });
  const record = async () =>
    (
      await db
        .select()
        .from(s.tournamentPrizePayments)
        .where(eq(s.tournamentPrizePayments.tournamentId, tournament))
    )[0];
  await workers().tick();
  assert.match((await record()).reason!, /fixture fee/);
  assert.equal(broadcasts, 0);
  pending = false;
  await workers().tick();
  assert.equal((await record()).status, 'signed');
  assert.equal(broadcasts, 1);
  await workers().tick();
  const receipt = await record();
  assert.equal(receipt.status, 'paid');
  assert.equal(receipt.snapshotId, snapshot.id);
  assert.deepEqual(receipt.amounts, expectedAmounts);
  assert.equal(receipt.wire, null);
  await workers().tick();
  assert.equal(broadcasts, 1);
}

void test('void settlement requires an audited match cancellation and clear disputes and results', async () => {
  const f = await fixture();
  const database = { db } as unknown as DatabaseService;
  const check = (outcome: string | null = null) =>
    settlementResult(database.db, f.match.id, 'cancelled', {
      outcome,
      revision: 2n,
    });
  await db
    .update(s.matches)
    .set({ state: 'cancelled', cancellationReason: 'Venue closed' })
    .where(eq(s.matches.id, f.match.id));
  assert.equal(await check(), null);
  await db.insert(s.auditEvents).values({
    actorId: f.owner.id,
    actorKind: 'user',
    resourceId: f.tournament.id,
    resourceType: 'tournament',
    action: 'operations.cancel',
    requestId: randomUUID(),
    reason: 'Venue closed',
    after: { matchId: f.match.id, state: 'cancelled' },
  });
  assert.deepEqual(await check('yes'), { side: 'void', revision: 3n });
  assert.deepEqual(await check('void'), { side: 'void', revision: 2n });
  const [dispute] = await db
    .insert(s.disputes)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      raisedBy: f.owner.id,
      reason: 'Review cancellation',
      deadlineAt: future,
    })
    .returning();
  assert.equal(await check(), null);
  await db
    .update(s.disputes)
    .set({ state: 'resolved' })
    .where(eq(s.disputes.id, dispute.id));
  const [draft] = await db
    .insert(s.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      enteredBy: f.owner.id,
      observationBasis: 'staff_observed',
      reason: 'Pending result',
    })
    .returning();
  assert.equal(await check(), null);
  await db
    .update(s.resultRevisions)
    .set({ state: 'rejected' })
    .where(eq(s.resultRevisions.id, draft.id));
  assert.deepEqual(await check(), { side: 'void', revision: 3n });
});

void test('team chat follows membership periods and retains reported evidence', async () => {
  const { owner, verifier, team, game } = await fixture();
  const database = { db } as unknown as DatabaseService;
  const chat = new TeamChatService(database, new AccessService(database));
  async function session(userId: string) {
    const [identity] = await db
      .insert(s.authIdentities)
      .values({
        userId,
        turnkeyUserId: randomUUID(),
        turnkeyOrganisationId: randomUUID(),
      })
      .returning();
    const [row] = await db
      .insert(s.authSessions)
      .values({
        userId,
        identityId: identity.id,
        tokenHash: randomUUID(),
        providerSessionHash: randomUUID(),
        publicKey: 'key',
        expiresAt: future,
      })
      .returning();
    return { userId, sessionId: row.id, capabilities: new Set<string>() };
  }
  const captain = await session(owner.id),
    player = await session(verifier.id);
  const room = { teamId: team.id };
  const send = { ...room, body: 'Practice at seven', clientId: randomUUID() };
  await chat.send(captain, send);
  await assert.rejects(chat.history(player, room), /membership/);
  const membership = { ...room, gameId: game.id, userId: verifier.id };
  const [member] = await db
    .insert(s.teamMembers)
    .values(membership)
    .returning();
  assert.equal((await chat.history(player, room)).items.length, 0);
  const next = { ...send, clientId: randomUUID(), body: 'Ready?' };
  await chat.send(captain, next);
  await chat.send(captain, next);
  const { items } = await chat.history(player, room);
  assert.equal(items.length, 1);
  assert.equal(items[0].body, next.body);
  const target = { ...room, messageId: items[0].id };
  assert.equal((await chat.unread(player, room)).unread, true);
  await chat.action(player, { ...target, action: 'read' });
  assert.equal((await chat.unread(player, room)).unread, false);
  await assert.rejects(
    chat.action(player, { ...target, action: 'hide' }),
    /owner/,
  );
  await chat.action(player, { ...target, action: 'report' });
  await chat.action(captain, { ...target, action: 'hide' });
  assert.equal((await chat.history(player, room)).items[0].body, null);
  const [evidence] = await db
    .select({ body: s.teamChatMessages.body })
    .from(s.teamChatReports)
    .innerJoin(
      s.teamChatMessages,
      eq(s.teamChatMessages.id, s.teamChatReports.messageId),
    )
    .where(eq(s.teamChatReports.messageId, target.messageId));
  assert.equal(evidence.body, next.body);
  await db
    .update(s.teamMembers)
    .set({ leftAt: new Date(), leaveReason: 'Left' })
    .where(eq(s.teamMembers.id, member.id));
  await assert.rejects(chat.history(player, room), /membership/);
  await assert.rejects(chat.send(player, next), /membership/);
  await db.insert(s.teamMembers).values(membership);
  assert.equal((await chat.history(player, room)).items.length, 0);
  await assert.rejects(
    chat.action(player, { ...target, action: 'report' }),
    /unavailable/,
  );
});
