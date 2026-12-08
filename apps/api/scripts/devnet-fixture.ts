// Provision one isolated Devnet rehearsal. No application identities are created.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { lineupCommitment } from '../src/markets/lineup';
import { MarketClient, quote } from '../src/markets/client';

const dir = resolve(__dirname, '../../../.local/devnet');
const teamSplitTest = process.argv.includes('--team-split');
const settlementTest = teamSplitTest || process.argv.includes('--settlement');
const stateDir = resolve(
  dir,
  teamSplitTest
    ? 'team-split-rehearsal'
    : settlementTest
      ? 'settlement-rehearsal'
      : 'rehearsal',
);
const rpc = new Connection('https://api.devnet.solana.com', 'finalized');
const program = new PublicKey('HHKpj5gBbYT4WVbrXfo9Pj4jGVNfLa1XrLsEM4MDZ6aB');
const token = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const associated = new PublicKey(
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
);
const system = SystemProgram.programId;
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({
  pubkey,
  isWritable,
  isSigner,
});
const ix = (
  programId: PublicKey,
  keys: ReturnType<typeof meta>[],
  data: Buffer,
) => new TransactionInstruction({ programId, keys, data });
const bytes = (uuid: string) => Buffer.from(uuid.replaceAll('-', ''), 'hex');
const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [owner.toBuffer(), token.toBuffer(), mint.toBuffer()],
    associated,
  )[0];
function key(path: string, create = false) {
  if (create && !existsSync(path))
    writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]), {
      flag: 'wx',
      mode: 0o600,
    });
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))),
  );
}

async function run() {
  assert.equal(
    await rpc.getGenesisHash(),
    'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  );
  assert((await rpc.getAccountInfo(program))?.executable);
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const payer = key(resolve(dir, 'deployer.json'));
  const local = (name: string) => key(resolve(stateDir, name + '.json'), true);
  const creator = local('creator'),
    reviewer = local('reviewer'),
    trader = local('trader');
  const collateral = local('test-usdc'),
    yes = local('yes'),
    no = local('no');
  const wallets = [local('team-one'), local('team-two')].map((k) =>
    k.publicKey.toBase58(),
  );
  const ids = resolve(stateDir, 'fixture.json');
  if (!existsSync(ids))
    writeFileSync(
      ids,
      JSON.stringify({
        fixture: randomUUID(),
        tournament: randomUUID(),
        teams: [randomUUID(), randomUUID()],
        cutoff: Math.floor(Date.now() / 1000) + 7 * 86400,
      }),
      { flag: 'wx', mode: 0o600 },
    );
  const binding = { ...JSON.parse(readFileSync(ids, 'utf8')), wallets };
  const client = new MarketClient(
    rpc,
    program,
    creator.publicKey,
    collateral.publicKey,
  );
  const {
    market: [market],
    pool: [pool],
  } = client.addresses(binding.fixture, binding.tournament);
  const members = teamSplitTest
    ? [local('member-one'), local('member-two'), local('member-three')]
    : [];
  const addresses = members.map((k) => k.publicKey.toBase58());
  if (teamSplitTest) {
    binding.wallets[0] = lineupCommitment(
      program,
      market,
      binding.teams[0],
      addresses,
    ).authority.toBase58();
    binding.wallets[1] = lineupCommitment(program, market, binding.teams[1], [
      local('opponent').publicKey.toBase58(),
    ]).authority.toBase58();
  }
  const send = async (
    instructions: TransactionInstruction[],
    signers: Keypair[] = [],
  ) =>
    sendAndConfirmTransaction(
      rpc,
      new Transaction().add(...instructions),
      [payer, ...signers],
      { commitment: 'finalized' },
    );
  const rent = await rpc.getMinimumBalanceForRentExemption(82);
  function mint(account: Keypair, authority: PublicKey) {
    return [
      SystemProgram.createAccount({
        fromPubkey: payer.publicKey,
        newAccountPubkey: account.publicKey,
        lamports: rent,
        space: 82,
        programId: token,
      }),
      ix(
        token,
        [meta(account.publicKey, true)],
        Buffer.concat([
          Buffer.from([20, 6]),
          authority.toBuffer(),
          Buffer.from([0]),
        ]),
      ),
    ];
  }
  const cash = (owner: PublicKey) => ata(owner, collateral.publicKey);
  const createCash = (owner: PublicKey) =>
    ix(
      associated,
      [
        meta(payer.publicKey, true, true),
        meta(cash(owner), true),
        meta(owner),
        meta(collateral.publicKey),
        meta(system),
        meta(token),
      ],
      Buffer.from([1]),
    );
  const credit = (owner: PublicKey, amount: bigint) =>
    ix(
      token,
      [
        meta(collateral.publicKey, true),
        meta(cash(owner), true),
        meta(creator.publicKey, false, true),
      ],
      Buffer.concat([Buffer.from([7]), u64(amount)]),
    );
  const official = meta(creator.publicKey, true, true);
  const unit = 1_000_000n;
  if (!(await rpc.getAccountInfo(collateral.publicKey))) {
    await send(
      [
        ...mint(collateral, creator.publicKey),
        ...[creator, trader].map((k) =>
          SystemProgram.transfer({
            fromPubkey: payer.publicKey,
            toPubkey: k.publicKey,
            lamports: 20_000_000,
          }),
        ),
        createCash(creator.publicKey),
        credit(creator.publicKey, 1000n * unit),
        createCash(trader.publicKey),
        credit(trader.publicKey, 10_100_000n),
      ],
      [collateral, creator],
    );
  }
  if (!(await rpc.getAccountInfo(pool))) {
    const shares = Buffer.alloc(10);
    for (let i = 0; i < 5; i++) shares.writeUInt16LE(2000, i * 2);
    await send(
      [
        createCash(pool),
        ix(
          program,
          [
            meta(pool, true),
            official,
            meta(collateral.publicKey),
            meta(cash(pool)),
            meta(system),
          ],
          Buffer.concat([
            Buffer.from([13]),
            bytes(binding.tournament),
            shares,
            reviewer.publicKey.toBuffer(),
          ]),
        ),
      ],
      [creator],
    );
  }
  if (!(await rpc.getAccountInfo(market))) {
    const terms = Buffer.alloc(16);
    terms.writeBigInt64LE(BigInt(binding.cutoff));
    terms.writeUInt32LE(settlementTest ? 30 : 300, 8);
    terms.writeUInt16LE(100, 12);
    terms.writeUInt16LE(5000, 14);
    await send(
      [
        ...mint(yes, market),
        ...mint(no, market),
        createCash(market),
        ix(
          program,
          [
            meta(market, true),
            official,
            meta(collateral.publicKey),
            meta(cash(creator.publicKey), true),
            meta(cash(market), true),
            meta(yes.publicKey, true),
            meta(no.publicKey, true),
            meta(system),
            meta(token),
            meta(pool, true),
          ],
          Buffer.concat([
            Buffer.from([14]),
            bytes(binding.fixture),
            ...binding.teams.map(bytes),
            ...wallets.map((w) => new PublicKey(w).toBuffer()),
            reviewer.publicKey.toBuffer(),
            terms,
            u64(1000n * unit),
          ]),
        ),
        ix(program, [meta(market, true), official], Buffer.from([1])),
      ],
      [creator, yes, no],
    );
  }
  const live = await client.read(binding);
  assert(live);
  const order = { direction: 'buy', side: 'yes', gross: 10n * unit } as const;
  const position = ata(trader.publicKey, yes.publicKey);
  if (!(await rpc.getAccountInfo(position))) {
    const expected = quote(live.state.reserves, live.state.feeBps, order);
    const { transaction } = await client.tradeTransaction(
      binding,
      trader.publicKey,
      order,
      expected.tokens,
      BigInt(Math.floor(Date.now() / 1000) + 90),
    );
    const sig = await sendAndConfirmTransaction(rpc, transaction, [trader], {
      commitment: 'finalized',
    });
    assert.equal(
      (await rpc.getTokenAccountBalance(position)).value.amount,
      String(expected.tokens),
    );
    assert.equal(
      (await rpc.getTokenAccountBalance(cash(trader.publicKey))).value.amount,
      '0',
    );
    console.log('Finalized YES purchase', sig);
  }
  if (settlementTest) {
    // This branch only operates on the synthetic identities in settlement-rehearsal.
    const read = async () => {
      const live = await client.read(binding);
      assert(live);
      return live;
    };
    const balance = async (account: PublicKey) =>
      BigInt((await rpc.getTokenAccountBalance(account)).value.amount);
    let current = await read();
    if (
      current.state.phase === 'open' &&
      current.state.volume === order.gross
    ) {
      const sale = {
        direction: 'sell',
        side: 'yes',
        gross: 5n * unit,
      } as const;
      const price = quote(current.state.reserves, current.state.feeBps, sale);
      const { transaction } = await client.tradeTransaction(
        binding,
        trader.publicKey,
        sale,
        price.tokens,
        BigInt(Math.floor(Date.now() / 1000) + 90),
      );
      console.log(
        'Finalized partial sale',
        await sendAndConfirmTransaction(rpc, transaction, [trader], {
          commitment: 'finalized',
        }),
      );
      current = await read();
    }
    assert.equal(current.state.volume, 15n * unit);
    assert.equal(current.state.fees, 150000n);
    const result = (tag: number) =>
      Buffer.concat([Buffer.from([tag, 0]), u64(1n)]);
    const command = (
      actor: PublicKey,
      data: Buffer,
      accounts: ReturnType<typeof meta>[] = [],
    ) =>
      ix(
        program,
        [meta(market, true), meta(actor, false, true), ...accounts],
        data,
      );
    if (current.state.phase === 'open') {
      console.log(
        'Proposed synthetic YES result',
        await send(
          [
            command(creator.publicKey, Buffer.from([3])),
            command(creator.publicKey, result(6)),
          ],
          [creator],
        ),
      );
      current = await read();
    }
    if (current.state.phase === 'proposed') {
      assert.equal(current.state.outcome, 'yes');
      assert.equal(current.state.revision, 1n);
      while (true) {
        const slot = await rpc.getSlot('confirmed');
        const chainTime = await rpc.getBlockTime(slot);
        if (
          chainTime !== null &&
          BigInt(chainTime) >= current.state.reviewUntil
        )
          break;
        const seconds =
          chainTime === null
            ? 3
            : Math.max(2, Number(current.state.reviewUntil) - chainTime);
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      }
      console.log(
        'Reviewer finalized',
        await send([command(reviewer.publicKey, result(8))], [reviewer]),
      );
      current = await read();
    }
    assert.equal(current.state.phase, 'settled');
    assert.equal(current.state.outcome, 'yes');
    const winner = current.state.wallets[0];
    if (!current.state.distributed) {
      const remaining = await balance(position);
      assert.equal(remaining, 9975124n);
      console.log(
        'Redeemed and distributed',
        await send(
          [
            createCash(winner),
            command(
              trader.publicKey,
              Buffer.concat([Buffer.from([9, 0]), u64(remaining)]),
              [
                meta(current.state.vault, true),
                meta(cash(trader.publicKey), true),
                meta(yes.publicKey, true),
                meta(position, true),
                meta(token),
              ],
            ),
            command(trader.publicKey, Buffer.from([10]), [
              meta(current.state.vault, true),
              meta(cash(creator.publicKey), true),
              meta(cash(winner), true),
              meta(token),
              meta(pool, true),
              meta(cash(pool), true),
            ]),
          ],
          [trader],
        ),
      );
    }
    current = await read();
    assert(current.state.distributed);
    assert.equal(await balance(position), 0n);
    assert.equal(await balance(cash(trader.publicKey)), 4950000n + 9975124n);
    assert.equal(
      await balance(cash(creator.publicKey)),
      current.state.reserves[0] + 75000n,
    );
    if (teamSplitTest) {
      for (const member of members) {
        if (
          (await rpc.getAccountInfo(cash(member.publicKey))) &&
          (await balance(cash(member.publicKey))) === 22500n
        )
          continue;
        if ((await rpc.getBalance(member.publicKey)) < 6000000)
          await send([
            SystemProgram.transfer({
              fromPubkey: payer.publicKey,
              toPubkey: member.publicKey,
              lamports: 6000000,
            }),
          ]);
        const claim = await client.teamClaimTransaction(
          binding,
          member.publicKey,
          addresses,
        );
        assert.equal(claim.amount, 22500n);
        console.log(
          'Team member claimed',
          await sendAndConfirmTransaction(rpc, claim.transaction, [member], {
            commitment: 'finalized',
          }),
        );
        assert.equal(await balance(cash(member.publicKey)), 22500n);
        await assert.rejects(
          client.teamClaimTransaction(binding, member.publicKey, addresses),
          /already claimed/,
        );
      }
      assert.equal(await balance(cash(winner)), 0n);
    } else assert.equal(await balance(cash(winner)), 67500n);
    assert.equal(await balance(cash(pool)), 7500n);
    assert.equal(current.prizes.contributions, 7500n);
    assert.equal(current.prizes.pending, 0n);
    assert.equal(await balance(current.state.vault), 0n);
    console.log(
      'Verified redemption and platform, team and prize pool balances.',
    );
  }
  const after = await client.read(binding);
  assert(after && after.state.volume >= order.gross);
  console.log(
    JSON.stringify(
      {
        fixture: binding.fixture,
        tournament: binding.tournament,
        market: market.toBase58(),
        pool: pool.toBase58(),
        creator: creator.publicKey.toBase58(),
        testUsdc: collateral.publicKey.toBase58(),
        trader: trader.publicKey.toBase58(),
        volume: String(after.state.volume),
        fees: String(after.state.fees),
        yesBaseUnits: (await rpc.getTokenAccountBalance(position)).value.amount,
        phase: after.state.phase,
      },
      null,
      2,
    ),
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
