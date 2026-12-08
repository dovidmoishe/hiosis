import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { Keypair, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as s from '../lib/db/schema';
import { migrationsFolder } from '../lib/db/paths';
import type { DatabaseService } from '../lib/db/database.service';
import type { MarketClient } from '../src/markets/client';
import { MarketsService } from '../src/markets/markets.service';
import { settlementResult } from '../src/markets/settlement-result';
import { MarketSettlement } from '../src/markets/settlement';

const client = new PGlite();
const db = drizzle(client, { schema: s });
const database = { db } as unknown as DatabaseService;
const key = () => Keypair.generate().publicKey;

before(async () => {
  await migrate(db, { migrationsFolder });
});
after(async () => {
  await client.close();
});

async function fixture() {
  const [owner] = await db
    .insert(s.users)
    .values({ displayName: 'Owner' })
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
      startsAt: new Date('2030-01-01Z'),
      state: 'published',
      publishedAt: new Date(),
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
    .values({
      tournamentId: tournament.id,
      stageId: stage.id,
      ordinal: 1,
      scheduledAt: new Date(Date.now() + 3600000),
    })
    .returning();
  return { owner, tournament, rule, match };
}

const operation = (
  f: Awaited<ReturnType<typeof fixture>>,
  action: string,
  after: Record<string, unknown>,
  resource: { type: string; id: string } = {
    type: 'tournament',
    id: f.tournament.id,
  },
) =>
  db.insert(s.auditEvents).values({
    actorId: f.owner.id,
    actorKind: 'user',
    resourceId: resource.id,
    resourceType: resource.type,
    action,
    requestId: randomUUID(),
    reason: 'Test',
    after,
  });
const cancel = (id: string) =>
  db.update(s.matches).set({ state: 'cancelled' }).where(eq(s.matches.id, id));

void test('a fixture cancelled by draw replacement, replay or event cancellation settles void', async () => {
  const check = (id: string, phase = 'closed', outcome: string | null = null) =>
    settlementResult(database.db, id, 'cancelled', {
      outcome,
      revision: 1n,
      phase,
    });

  const replaced = await fixture();
  await cancel(replaced.match.id);
  assert.equal(await check(replaced.match.id), null);
  await operation(replaced, 'operations.draw_replaced', {
    impact: { matches: [{ id: randomUUID() }] },
  });
  assert.equal(await check(replaced.match.id), null);
  await operation(replaced, 'operations.draw_replaced', {
    impact: { matches: [{ id: replaced.match.id, state: 'scheduled' }] },
  });
  assert.deepEqual(await check(replaced.match.id), {
    side: 'void',
    revision: 2n,
  });
  assert.deepEqual(await check(replaced.match.id, 'proposed', 'void'), {
    side: 'void',
    revision: 1n,
  });
  // A held void proposal needs a fresh revision.
  assert.deepEqual(await check(replaced.match.id, 'under_review', 'void'), {
    side: 'void',
    revision: 2n,
  });

  const [draft] = await db
    .insert(s.resultRevisions)
    .values({
      matchId: replaced.match.id,
      tournamentId: replaced.tournament.id,
      ruleVersionId: replaced.rule.id,
      revision: 1,
      enteredBy: replaced.owner.id,
      observationBasis: 'staff_observed',
      reason: 'Pending result',
    })
    .returning();
  assert.equal(await check(replaced.match.id), null);
  await db
    .update(s.resultRevisions)
    .set({ state: 'rejected' })
    .where(eq(s.resultRevisions.id, draft.id));
  assert.equal((await check(replaced.match.id))?.side, 'void');
  const [dispute] = await db
    .insert(s.disputes)
    .values({
      matchId: replaced.match.id,
      tournamentId: replaced.tournament.id,
      raisedBy: replaced.owner.id,
      reason: 'Review replacement',
      deadlineAt: new Date('2030-01-01Z'),
    })
    .returning();
  assert.equal(await check(replaced.match.id), null);
  await db
    .update(s.disputes)
    .set({ state: 'resolved' })
    .where(eq(s.disputes.id, dispute.id));

  const replayed = await fixture();
  await cancel(replayed.match.id);
  await operation(
    replayed,
    'result.replay_ordered',
    { replacementId: randomUUID() },
    { type: 'result', id: replayed.match.id },
  );
  assert.equal((await check(replayed.match.id))?.side, 'void');

  const event = await fixture();
  await cancel(event.match.id);
  await operation(event, 'competition.cancel', { state: 'cancelled' });
  assert.equal(await check(event.match.id), null);
  await db
    .update(s.tournaments)
    .set({ state: 'cancelled' })
    .where(eq(s.tournaments.id, event.tournament.id));
  assert.equal((await check(event.match.id))?.side, 'void');
});

void test('close and settle a funded market whose draw was replaced, without stored terms', async () => {
  const f = await fixture();
  const id = f.match.id;
  await db.insert(s.marketAutomation).values({
    tournamentId: f.tournament.id,
    enabled: true,
    leadHours: 48,
    seed: 10,
    budget: 10,
  });
  await db.insert(s.fixtureFunding).values({
    matchId: id,
    tournamentId: f.tournament.id,
    seed: 10,
    cutoff: 1,
    lastHeight: 1,
  });
  const creator = Keypair.generate(),
    reviewer = Keypair.generate();
  const teams = [randomUUID(), randomUUID()];
  const live = {
    market: key(),
    pool: key(),
    prizes: { vault: key() },
    slot: 1,
    state: {
      phase: 'open',
      outcome: null as string | null,
      revision: 0n,
      reviewUntil: 0n,
      reviewer: reviewer.publicKey,
      teams,
      wallets: [key(), key()],
    },
  };
  let height = 10;
  const statuses = new Map<string, string>();
  const sent: { signature: string; recorded: number }[] = [];
  const intents = async () =>
    (
      await db.execute<{ action: string; after: { signature: string } }>(
        sql`select action,after from audit_events where resource_id=${id} and action like 'market.%' order by created_at,id`,
      )
    ).rows;
  const chain = {
    program: key(),
    readMarket: () => Promise.resolve(live),
    rpc: {
      getLatestBlockhash: () =>
        Promise.resolve({
          blockhash: key().toBase58(),
          lastValidBlockHeight: height + 5,
        }),
      sendRawTransaction: async (raw: Buffer) => {
        const tx = Transaction.from(raw);
        assert.ok(tx.verifySignatures());
        const signature = bs58.encode(tx.signature!);
        // The signed intent is committed before its broadcast.
        const recorded = (await intents()).filter(
          (r) => r.after.signature === signature,
        ).length;
        sent.push({ signature, recorded });
        return signature;
      },
      getSignatureStatuses: ([signature]: string[]) =>
        Promise.resolve({
          value: [
            statuses.has(signature)
              ? { confirmationStatus: statuses.get(signature), err: null }
              : null,
          ],
        }),
      getBlockHeight: () => Promise.resolve(height),
    },
  } as unknown as MarketClient;
  const markets = new MarketsService(database);
  const worker = new MarketSettlement(
    database,
    markets,
    chain,
    creator,
    reviewer,
    0,
  );

  await worker.closePass();
  assert.equal(sent.length, 0, 'scheduled fixtures keep trading');

  // Draw replacement cancels the match and supersedes its draw.
  await cancel(id);
  await operation(f, 'operations.draw_replaced', {
    impact: { matches: [{ id }] },
  });
  const found = await markets.funded(id, chain, database.db, false);
  assert.deepEqual(found?.binding.teams, teams);
  assert.equal(found?.binding.acceptingTrades, false);
  await markets.closeNow(id);

  await worker.closePass([id]);
  await worker.drain();
  assert.equal(sent.length, 2, 'sent, then rebroadcast while pending');
  assert.ok(sent.every((x) => x.recorded === 1));
  await worker.closePass();
  assert.equal((await intents()).length, 1, 'one close intent');

  // Finalized close is recorded; the void proposal follows in the same pass.
  statuses.set(sent[0].signature, 'finalized');
  live.state.phase = 'closed';
  await worker.settlePass();
  const afterClose = await intents();
  assert.deepEqual(
    afterClose.map((r) => r.action),
    ['market.pending', 'market.closed', 'market.pending'],
  );
  const proposal = afterClose[2].after.signature;

  // An expired proposal is recorded and replaced by a fresh signature.
  height += 10;
  await worker.settlePass();
  const actions = (await intents()).map((r) => r.action);
  assert.deepEqual(actions.slice(3), ['market.expired', 'market.pending']);
  assert.notEqual((await intents())[4].after.signature, proposal);
});
