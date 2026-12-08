import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import bs58 from 'bs58';
import {
  ata,
  createAta,
  decodePool,
  MarketClient,
  type MarketBinding,
  meta,
  signatureState,
  TOKEN,
  withTimeout,
} from './client';

const uuid = (value: string) => Buffer.from(value.replaceAll('-', ''), 'hex');

export type FundingTerms = {
  reviewSeconds: number;
  feeBps: number;
  teamShareBps: number;
  prizeShares: number[];
};
// Organiser market settings only carry the lead time, seed and budget. These
// platform terms are fixed per worker and can be overridden by its environment.
export const DEFAULT_REVIEW_SECONDS = 300;
export const DEFAULT_FEE_BPS = 100;
export const DEFAULT_TEAM_SHARE_BPS = 5000;
export const DEFAULT_PRIZE_SHARES = [2000, 2000, 2000, 2000, 2000];
export function fundingTerms(
  env: NodeJS.ProcessEnv = process.env,
): FundingTerms {
  const int = (name: string, fallback: number, min: number, max: number) => {
    const raw = env[name]?.trim();
    const value = raw ? Number(raw) : fallback;
    if (!Number.isInteger(value) || value < min || value > max)
      throw new Error(`${name} must be an integer from ${min} to ${max}`);
    return value;
  };
  const shares = env.MARKET_PRIZE_SHARES_BPS?.trim()
    ? env.MARKET_PRIZE_SHARES_BPS.split(',').map((v) => Number(v.trim()))
    : DEFAULT_PRIZE_SHARES;
  if (
    shares.length !== 5 ||
    shares.some((v) => !Number.isInteger(v) || v < 1) ||
    shares.reduce((a, b) => a + b, 0) !== 10000
  )
    throw new Error(
      'MARKET_PRIZE_SHARES_BPS must list five positive basis-point weights totalling 10000',
    );
  return {
    reviewSeconds: int(
      'MARKET_REVIEW_SECONDS',
      DEFAULT_REVIEW_SECONDS,
      1,
      2 ** 32 - 1,
    ),
    feeBps: int('MARKET_FEE_BPS', DEFAULT_FEE_BPS, 0, 9999),
    teamShareBps: int(
      'MARKET_TEAM_SHARE_BPS',
      DEFAULT_TEAM_SHARE_BPS,
      0,
      10000,
    ),
    prizeShares: shares,
  };
}

export function fundingTransaction(
  chain: MarketClient,
  binding: MarketBinding,
  reviewer: PublicKey,
  cutoff: number,
  seed: number,
  rent: number,
  outcomes: Keypair[],
  { reviewSeconds, feeBps, teamShareBps }: FundingTerms = fundingTerms(),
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
  terms.writeUInt32LE(reviewSeconds, 8);
  terms.writeUInt16LE(feeBps, 12);
  terms.writeUInt16LE(teamShareBps, 14);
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
    private readonly terms = fundingTerms(),
  ) {}

  async observe(fixture: string, tournament: string) {
    const { rpc } = this.chain;
    const {
      market: [market],
    } = this.chain.addresses(fixture, tournament);
    const epoch = await withTimeout(rpc.getEpochInfo('finalized'));
    // Observe the PDA at or after the height used for expiry, even across RPC nodes.
    const account = await withTimeout(
      rpc.getAccountInfo(market, {
        commitment: 'finalized',
        minContextSlot: epoch.absoluteSlot,
      }),
    );
    if (account && !account.owner.equals(this.chain.program))
      throw new Error('Unexpected market owner');
    return { exists: !!account, height: epoch.blockHeight! };
  }

  async prepare(
    binding: MarketBinding,
    cutoff: number,
    seed: number,
  ): Promise<
    | { issue: string; bytes?: undefined; height?: undefined }
    | { issue?: undefined; bytes: string; height: number }
  > {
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
      this.terms.prizeShares.forEach((bps, rank) =>
        shares.writeUInt16LE(bps, rank * 2),
      );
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
      const block = await withTimeout(rpc.getLatestBlockhash('finalized'));
      const create = new Transaction({ feePayer: creator, ...block }).add(
        createAta(creator, pool, collateral),
        init,
      );
      create.sign(this.signer);
      const creating = { issue: 'Creating the tournament prize pool' } as const;
      try {
        await withTimeout(
          rpc.sendRawTransaction(create.serialize(), { maxRetries: 0 }),
        );
      } catch {
        return creating;
      }
      // Not yet final: report it and let the next tick observe the pool.
      if (
        (await signatureState(
          rpc,
          bs58.encode(create.signature!),
          block.lastValidBlockHeight,
          60_000,
        )) !== 'finalized'
      )
        return creating;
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
      this.terms,
    );
    const block = await withTimeout(rpc.getLatestBlockhash('finalized'));
    tx.recentBlockhash = block.blockhash;
    tx.sign(this.signer, ...outcomes);
    return {
      bytes: tx.serialize().toString('base64'),
      height: block.lastValidBlockHeight,
    } as const;
  }

  async broadcast(bytes: string) {
    await withTimeout(
      this.chain.rpc.sendRawTransaction(Buffer.from(bytes, 'base64'), {
        preflightCommitment: 'confirmed',
        maxRetries: 0,
      }),
    );
  }
}
