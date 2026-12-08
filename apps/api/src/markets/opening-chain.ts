import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import {
  ata,
  createAta,
  decodePool,
  MarketClient,
  type MarketBinding,
  meta,
  TOKEN,
} from './client';

const uuid = (value: string) => Buffer.from(value.replaceAll('-', ''), 'hex');

export function fundingTransaction(
  chain: MarketClient,
  binding: MarketBinding,
  reviewer: PublicKey,
  cutoff: number,
  seed: number,
  rent: number,
  outcomes: Keypair[],
) {
  const { creator, program, collateral } = chain;
  const {
    market: [market],
    pool: [pool],
  } = chain.addresses(binding.fixture, binding.tournament);
  const official = meta(creator, true, true);
  const transaction = new Transaction({ feePayer: creator });
  for (const { publicKey } of outcomes) {
    transaction.add(
      SystemProgram.createAccount({
        fromPubkey: creator,
        newAccountPubkey: publicKey,
        lamports: rent,
        space: 82,
        programId: TOKEN,
      }),
      new TransactionInstruction({
        programId: TOKEN,
        keys: [meta(publicKey, true)],
        data: Buffer.concat([
          Buffer.from([20, 6]),
          market.toBuffer(),
          Buffer.from([0]),
        ]),
      }),
    );
  }
  const terms = Buffer.alloc(24);
  terms.writeBigInt64LE(BigInt(cutoff));
  terms.writeUInt32LE(300, 8);
  terms.writeUInt16LE(100, 12);
  terms.writeUInt16LE(5000, 14);
  terms.writeBigUInt64LE(BigInt(seed) * 1_000_000n, 16);
  return transaction.add(
    createAta(creator, market, collateral),
    new TransactionInstruction({
      programId: program,
      keys: [
        meta(market, true),
        official,
        meta(collateral),
        meta(ata(creator, collateral), true),
        meta(ata(market, collateral), true),
        ...outcomes.map((k) => meta(k.publicKey, true)),
        meta(SystemProgram.programId),
        meta(TOKEN),
        meta(pool, true),
      ],
      data: Buffer.concat([
        Buffer.from([14]),
        uuid(binding.fixture),
        ...binding.teams.map(uuid),
        ...binding.wallets.map((w) => new PublicKey(w).toBuffer()),
        reviewer.toBuffer(),
        terms,
      ]),
    }),
    new TransactionInstruction({
      programId: program,
      keys: [meta(market, true), official],
      data: Buffer.from([1]),
    }),
  );
}

export class OpeningChain {
  constructor(
    private readonly chain: MarketClient,
    private readonly signer: Keypair,
    private readonly reviewer: PublicKey,
  ) {}

  async observe(fixture: string, tournament: string) {
    const { rpc } = this.chain;
    const {
      market: [market],
    } = this.chain.addresses(fixture, tournament);
    const epoch = await rpc.getEpochInfo('finalized');
    // Observe the PDA at or after the height used for expiry, even across RPC nodes.
    const account = await rpc.getAccountInfo(market, {
      commitment: 'finalized',
      minContextSlot: epoch.absoluteSlot,
    });
    if (account && !account.owner.equals(this.chain.program))
      throw new Error('Unexpected market owner');
    return { exists: !!account, height: epoch.blockHeight! };
  }

  async prepare(binding: MarketBinding, cutoff: number, seed: number) {
    const { rpc, program, creator, collateral } = this.chain;
    const {
      pool: [pool],
    } = this.chain.addresses(binding.fixture, binding.tournament);
    const [cash, existingPool] = await rpc.getMultipleAccountsInfo(
      [ata(creator, collateral), pool],
      'finalized',
    );
    if (
      !cash ||
      !cash.owner.equals(TOKEN) ||
      cash.data.readBigUInt64LE(64) < BigInt(seed) * 1_000_000n
    )
      return { issue: 'Waiting for treasury Test USDC' } as const;
    const rent = await rpc.getMinimumBalanceForRentExemption(82);
    const requiredRent =
      2 * rent +
      (await rpc.getMinimumBalanceForRentExemption(165)) +
      (await rpc.getMinimumBalanceForRentExemption(512));
    const poolRent = existingPool
      ? 0
      : (await rpc.getMinimumBalanceForRentExemption(256)) +
        (await rpc.getMinimumBalanceForRentExemption(165));
    if (
      (await rpc.getBalance(creator, 'finalized')) <
      requiredRent + poolRent + 20000
    )
      return { issue: 'Waiting for Devnet transaction funding' } as const;
    if (existingPool) {
      const info = decodePool(existingPool.data);
      if (
        !existingPool.owner.equals(program) ||
        info.paid ||
        !info.reviewer.equals(this.reviewer) ||
        !info.collateral.equals(collateral) ||
        !info.creator.equals(creator) ||
        info.tournament !== binding.tournament
      )
        return { issue: 'Tournament prize pool needs review' } as const;
    } else {
      const shares = Buffer.alloc(10);
      for (let rank = 0; rank < 5; rank++) shares.writeUInt16LE(2000, rank * 2);
      const init = new TransactionInstruction({
        programId: program,
        keys: [
          meta(pool, true),
          meta(creator, true, true),
          meta(collateral),
          meta(ata(pool, collateral)),
          meta(SystemProgram.programId),
        ],
        data: Buffer.concat([
          Buffer.from([13]),
          uuid(binding.tournament),
          shares,
          this.reviewer.toBuffer(),
        ]),
      });
      await sendAndConfirmTransaction(
        rpc,
        new Transaction().add(createAta(creator, pool, collateral), init),
        [this.signer],
        { commitment: 'finalized' },
      );
    }
    const outcomes = [Keypair.generate(), Keypair.generate()];
    const tx = fundingTransaction(
      this.chain,
      binding,
      this.reviewer,
      cutoff,
      seed,
      rent,
      outcomes,
    );
    const block = await rpc.getLatestBlockhash('finalized');
    tx.recentBlockhash = block.blockhash;
    tx.sign(this.signer, ...outcomes);
    return {
      bytes: tx.serialize().toString('base64'),
      height: block.lastValidBlockHeight,
    } as const;
  }

  async broadcast(bytes: string) {
    await this.chain.rpc.sendRawTransaction(Buffer.from(bytes, 'base64'), {
      preflightCommitment: 'confirmed',
      maxRetries: 0,
    });
  }
}
