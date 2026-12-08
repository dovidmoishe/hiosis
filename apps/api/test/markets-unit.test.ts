import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Connection, Keypair } from '@solana/web3.js';
import { MarketClient, RpcTimeout, withTimeout } from '../src/markets/client';
import {
  DEFAULT_PRIZE_SHARES,
  fundingTerms,
} from '../src/markets/opening-chain';
import { settlementStep } from '../src/markets/settlement-result';
import { settlementConfig } from '../src/markets/settlement';

const key = () => Keypair.generate().publicKey;
const uuid = (id: string) => Buffer.from(id.replaceAll('-', ''), 'hex');
const u = (n: number | bigint, bytes: 1 | 2 | 4 | 8) => {
  const b = Buffer.alloc(bytes);
  if (bytes === 1) b[0] = Number(n);
  if (bytes === 2) b.writeUInt16LE(Number(n));
  if (bytes === 4) b.writeUInt32LE(Number(n));
  if (bytes === 8) b.writeBigInt64LE(BigInt(n));
  return b;
};

void describe('settlementStep', () => {
  const chain = (phase: string, outcome: string | null, revision: bigint) => ({
    phase,
    outcome,
    revision,
    reviewUntil: 100n,
  });
  void it('proposes from a closed market', () => {
    assert.deepEqual(
      settlementStep(
        chain('closed', null, 0n),
        { side: 'yes', revision: 2n },
        0n,
      ),
      { kind: 'propose', side: 'yes', revision: 2n, hold: false },
    );
  });
  void it('re-proposes a market held under review at a higher revision', () => {
    assert.deepEqual(
      settlementStep(
        chain('under_review', 'yes', 2n),
        { side: 'yes', revision: 2n },
        0n,
      ),
      { kind: 'propose', side: 'yes', revision: 3n, hold: false },
    );
  });
  void it('finalizes a matching proposal that ran ahead of the result revision', () => {
    assert.deepEqual(
      settlementStep(
        chain('proposed', 'yes', 3n),
        { side: 'yes', revision: 2n },
        100n,
      ),
      { kind: 'finalize', side: 'yes', revision: 3n },
    );
  });
  void it('waits for the review window', () => {
    assert.equal(
      settlementStep(
        chain('proposed', 'void', 1n),
        { side: 'void', revision: 1n },
        99n,
      ),
      null,
    );
  });
  void it('holds and replaces a proposal whose result changed', () => {
    assert.deepEqual(
      settlementStep(
        chain('proposed', 'yes', 2n),
        { side: 'no', revision: 2n },
        500n,
      ),
      { kind: 'propose', side: 'no', revision: 3n, hold: true },
    );
    assert.deepEqual(
      settlementStep(
        chain('proposed', 'yes', 2n),
        { side: 'yes', revision: 4n },
        500n,
      ),
      { kind: 'propose', side: 'yes', revision: 4n, hold: true },
    );
  });
  void it('leaves trading and settled phases alone', () => {
    for (const phase of ['open', 'settled'])
      assert.equal(
        settlementStep(
          chain(phase, null, 0n),
          { side: 'void', revision: 1n },
          0n,
        ),
        null,
      );
  });
});

void describe('worker configuration', () => {
  const env = {
    MARKET_RPC_URL: 'https://api.devnet.solana.com',
    MARKET_PROGRAM_ID: key().toBase58(),
    MARKET_CREATOR: key().toBase58(),
    MARKET_TEST_USDC_MINT: key().toBase58(),
    MARKET_CREATOR_KEY_FILE: '/keys/creator.json',
    MARKET_REVIEWER_KEY_FILE: '/keys/reviewer.json',
  };
  void it('names every missing variable', () => {
    assert.throws(
      () =>
        settlementConfig({
          ...env,
          MARKET_PROGRAM_ID: '',
          MARKET_TEST_USDC_MINT: undefined,
        }),
      /Missing settlement worker configuration: MARKET_PROGRAM_ID, MARKET_TEST_USDC_MINT$/,
    );
  });
  void it('rejects malformed addresses', () => {
    assert.throws(
      () => settlementConfig({ ...env, MARKET_CREATOR: 'nope' }),
      /MARKET_CREATOR must be a base58 Solana address/,
    );
    assert.equal(settlementConfig(env).creator.toBase58(), env.MARKET_CREATOR);
  });
  void it('defaults and validates funding terms', () => {
    assert.deepEqual(fundingTerms({}), {
      reviewSeconds: 300,
      feeBps: 100,
      teamShareBps: 5000,
      prizeShares: DEFAULT_PRIZE_SHARES,
    });
    const custom = fundingTerms({
      MARKET_FEE_BPS: '250',
      MARKET_PRIZE_SHARES_BPS: '5000,2500,1250,750,500',
    });
    assert.equal(custom.feeBps, 250);
    assert.deepEqual(custom.prizeShares, [5000, 2500, 1250, 750, 500]);
    assert.throws(() => fundingTerms({ MARKET_FEE_BPS: '10000' }));
    assert.throws(() => fundingTerms({ MARKET_PRIZE_SHARES_BPS: '5000,5000' }));
  });
});

void describe('MarketClient.readMarket', () => {
  const program = key(),
    creator = key(),
    collateral = key();
  const fixture = randomUUID(),
    tournament = randomUUID(),
    teams = [randomUUID(), randomUUID()],
    wallets = [key(), key()];
  const rpc = {} as Connection;
  const client = new MarketClient(rpc, program, creator, collateral);
  const {
    market: [, bump],
    pool: [pool, poolBump],
  } = client.addresses(fixture, tournament);
  const market = (version: number) =>
    Buffer.concat([
      u(version, 1),
      uuid(fixture),
      ...teams.map(uuid),
      ...wallets.map((w) => w.toBuffer()),
      key().toBuffer(),
      u(1, 8),
      u(300, 4),
      u(100, 2),
      u(5000, 2),
      creator.toBuffer(),
      key().toBuffer(),
      collateral.toBuffer(),
      key().toBuffer(),
      key().toBuffer(),
      u(bump, 1),
      u(3, 1),
      u(10, 8),
      u(10, 8),
      u(0, 8),
      u(0, 8),
      u(0, 8),
      u(0, 8),
      u(0, 1),
      u(0, 8),
      u(0, 1),
      ...(version === 2 ? [pool.toBuffer()] : []),
    ]);
  const prizes = Buffer.concat([
    u(80, 1),
    uuid(tournament),
    creator.toBuffer(),
    key().toBuffer(),
    collateral.toBuffer(),
    key().toBuffer(),
    ...DEFAULT_PRIZE_SHARES.map((s) => u(s, 2)),
    u(poolBump, 1),
    u(1, 8),
    u(0, 8),
    u(0, 1),
    Buffer.alloc(16),
  ]);
  const serve = (data: Buffer) =>
    Object.assign(rpc, {
      getMultipleAccountsInfoAndContext: () =>
        Promise.resolve({
          context: { slot: 9 },
          value: [data, prizes].map((d) => ({
            data: d,
            owner: program,
            executable: false,
            lamports: 1,
          })),
        }),
    });

  void it('keeps the funded terms when the current binding changed', async () => {
    serve(market(2));
    const live = await client.readMarket(fixture, tournament);
    assert.equal(live?.state.phase, 'closed');
    assert.deepEqual(live?.state.teams, teams);
    await assert.rejects(
      client.read({
        fixture,
        tournament,
        teams,
        wallets: [key().toBase58(), wallets[1].toBase58()],
      }),
      /Fixture binding mismatch/,
    );
  });
  void it('rejects standalone v1 markets explicitly', async () => {
    serve(market(1));
    await assert.rejects(
      client.readMarket(fixture, tournament),
      /Unsupported market version/,
    );
  });
});

void it('withTimeout rejects a stalled call', async () => {
  await assert.rejects(
    withTimeout(new Promise(() => undefined), 5),
    (e) => e instanceof RpcTimeout,
  );
  assert.equal(await withTimeout(Promise.resolve(1), 5), 1);
});
