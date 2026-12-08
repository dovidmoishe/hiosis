import { lineupCommitment } from './lineup';
import {
  Connection,
  type AccountInfo,
  type Commitment,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';

const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ASSOCIATED = new PublicKey(
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
);
const phases = [
  'funded',
  'open',
  'paused',
  'closed',
  'proposed',
  'under_review',
  'settled',
] as const;
const MAX = (1n << 64n) - 1n;
function u64(n: bigint) {
  if (n < 0n || n > MAX) throw new RangeError('Amount outside u64 range');
  return n;
}
function uuidBytes(id: string) {
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))
    throw new Error('Invalid UUID');
  return Buffer.from(id.replaceAll('-', ''), 'hex');
}
class Reader {
  private offset = 0;
  constructor(private readonly data: Buffer) {}
  bytes(n: number) {
    if (this.offset + n > this.data.length)
      throw new Error('Truncated account');
    const start = this.offset;
    this.offset += n;
    return this.data.subarray(start, this.offset);
  }
  byte() {
    return this.bytes(1)[0];
  }
  u16() {
    return this.bytes(2).readUInt16LE();
  }
  u32() {
    return this.bytes(4).readUInt32LE();
  }
  u64() {
    return this.bytes(8).readBigUInt64LE();
  }
  i64() {
    return this.bytes(8).readBigInt64LE();
  }
  key() {
    return new PublicKey(this.bytes(32));
  }
  uuid() {
    const h = this.bytes(16).toString('hex');
    return [
      h.slice(0, 8),
      h.slice(8, 12),
      h.slice(12, 16),
      h.slice(16, 20),
      h.slice(20),
    ].join('-');
  }
  end() {
    if (this.offset !== this.data.length)
      throw new Error('Unexpected account extension');
  }
}
export function decodeMarket(data: Buffer) {
  const r = new Reader(data),
    version = r.byte();
  if (version !== 1 && version !== 2) throw new Error('Unknown market version');
  const fixture = r.uuid(),
    teams = [r.uuid(), r.uuid()],
    wallets = [r.key(), r.key()],
    reviewer = r.key();
  const cutoff = r.i64(),
    reviewSeconds = r.u32(),
    feeBps = r.u16(),
    teamShareBps = r.u16();
  const creator = r.key(),
    vault = r.key(),
    collateral = r.key(),
    mints = [r.key(), r.key()],
    bump = r.byte(),
    phase = phases[r.byte()];
  const reserves: [bigint, bigint] = [r.u64(), r.u64()],
    volume = r.u64() + (r.u64() << 64n);
  const fees = r.u64(),
    revision = r.u64(),
    outcome = ['yes', 'no', 'void'][r.byte()],
    reviewUntil = r.i64(),
    distributed = r.byte();
  const pool = version === 2 ? r.key() : null;
  r.end();
  if (
    !phase ||
    !outcome ||
    distributed > 1 ||
    feeBps >= 10000 ||
    teamShareBps > 10000 ||
    reserves.includes(0n)
  )
    throw new Error('Invalid market state');
  return {
    version,
    fixture,
    teams,
    wallets,
    reviewer,
    cutoff,
    reviewSeconds,
    feeBps,
    teamShareBps,
    creator,
    vault,
    collateral,
    mints,
    bump,
    phase,
    reserves,
    volume,
    fees,
    revision,
    outcome: ['proposed', 'under_review', 'settled'].includes(phase)
      ? outcome
      : null,
    reviewUntil,
    distributed: !!distributed,
    pool,
  };
}
export function decodePool(data: Buffer) {
  const r = new Reader(data);
  if (r.byte() !== 80) throw new Error('Invalid pool tag');
  const tournament = r.uuid(),
    creator = r.key(),
    reviewer = r.key(),
    collateral = r.key(),
    vault = r.key(),
    shares = Array.from({ length: 5 }, () => r.u16()),
    bump = r.byte(),
    pending = r.u64(),
    contributions = r.u64(),
    paid = r.byte(),
    snapshot = r.uuid();
  r.end();
  if (
    paid > 1 ||
    shares.includes(0) ||
    shares.reduce((a, b) => a + b, 0) !== 10000
  )
    throw new Error('Invalid pool state');
  return {
    tournament,
    creator,
    reviewer,
    collateral,
    vault,
    shares,
    bump,
    pending,
    contributions,
    paid: !!paid,
    snapshot,
  };
}
export type Order = {
  direction: 'buy' | 'sell';
  side: 'yes' | 'no';
  gross: bigint;
};
export function quote(
  reserves: [bigint, bigint],
  feeBps: number,
  order: Order,
) {
  const i = order.side === 'yes' ? 0 : 1,
    buy = order.direction === 'buy',
    gross = u64(order.gross);
  const chosen = u64(reserves[i]),
    other = u64(reserves[1 - i]);
  if (
    !gross ||
    !chosen ||
    !other ||
    !Number.isInteger(feeBps) ||
    feeBps < 0 ||
    feeBps >= 10000
  )
    throw new RangeError('Invalid quote');
  const remaining = u64(buy ? other + gross : other - gross);
  if (!remaining) throw new RangeError('Insufficient liquidity');
  const after = u64((chosen * other + remaining - 1n) / remaining);
  const tokens = u64(gross + (buy ? chosen - after : after - chosen)),
    fee = (gross * BigInt(feeBps)) / 10000n;
  const next: [bigint, bigint] = [...reserves];
  next[i] = after;
  next[1 - i] = remaining;
  return {
    tokens,
    fee,
    gross,
    cash: u64(buy ? gross + fee : gross - fee),
    reserves: next,
  };
}
export const meta = (
  pubkey: PublicKey,
  isWritable = false,
  isSigner = false,
) => ({
  pubkey,
  isWritable,
  isSigner,
});
export const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN.toBuffer(), mint.toBuffer()],
    ASSOCIATED,
  )[0];
export function createAta(payer: PublicKey, owner: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: ASSOCIATED,
    data: Buffer.from([1]),
    keys: [
      meta(payer, true, true),
      meta(ata(owner, mint), true),
      meta(owner),
      meta(mint),
      meta(SystemProgram.programId),
      meta(TOKEN),
    ],
  });
}
export { TOKEN };
export const RPC_TIMEOUT_MS = 15_000;
export class RpcTimeout extends Error {}
export function withTimeout<T>(work: Promise<T>, ms = RPC_TIMEOUT_MS) {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new RpcTimeout('Solana RPC timed out')),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}
// Every HTTP request is aborted after the timeout so a stalled node cannot hold a worker.
export function marketConnection(
  url: string,
  commitment: Commitment,
  ms = Number(process.env.MARKET_RPC_TIMEOUT_MS ?? RPC_TIMEOUT_MS),
) {
  return new Connection(url, {
    commitment,
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      fetch(input, { ...init, signal: AbortSignal.timeout(ms) }),
  });
}
export type SignatureState = 'finalized' | 'failed' | 'expired' | 'pending';
// Polls instead of subscribing, so callers can bound the wait and retry later.
export async function signatureState(
  rpc: Connection,
  signature: string,
  lastValidBlockHeight: number,
  waitMs = 0,
): Promise<SignatureState> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const {
      value: [status],
    } = await withTimeout(
      rpc.getSignatureStatuses([signature], {
        searchTransactionHistory: true,
      }),
    );
    if (status?.err) return 'failed';
    if (status?.confirmationStatus === 'finalized') return 'finalized';
    if (
      !status &&
      (await withTimeout(rpc.getBlockHeight('finalized'))) >
        lastValidBlockHeight
    )
      return 'expired';
    if (Date.now() >= deadline) return 'pending';
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
export type MarketBinding = {
  fixture: string;
  tournament: string;
  teams: string[];
  wallets: string[];
};
export class TradeUnavailable extends Error {}

function tokenAmount(
  account: AccountInfo<Buffer>,
  mint: PublicKey,
  holder: PublicKey,
) {
  const data = account.data;
  if (
    !account.owner.equals(TOKEN) ||
    data.length !== 165 ||
    !data.subarray(0, 32).equals(mint.toBuffer()) ||
    !data.subarray(32, 64).equals(holder.toBuffer())
  )
    throw new TradeUnavailable('Invalid token account');
  return data.readBigUInt64LE(64);
}

export class MarketClient {
  constructor(
    readonly rpc: Connection,
    readonly program: PublicKey,
    readonly creator: PublicKey,
    readonly collateral: PublicKey,
  ) {}
  addresses(fixture: string, tournament: string) {
    const derive = (kind: string, id: string) =>
      PublicKey.findProgramAddressSync(
        [Buffer.from(kind), this.creator.toBuffer(), uuidBytes(id)],
        this.program,
      );
    return {
      market: derive('market', fixture),
      pool: derive('prizes', tournament),
    };
  }
  // Reads the official market at its PDA without assuming the current fixture terms.
  async readMarket(fixture: string, tournament: string) {
    const {
      market: [market, bump],
      pool: [pool, poolBump],
    } = this.addresses(fixture, tournament);
    const {
      context,
      value: [m, p],
    } = await withTimeout(
      this.rpc.getMultipleAccountsInfoAndContext([market, pool], 'confirmed'),
    );
    if (!m) return null;
    if (!m.owner.equals(this.program) || m.executable)
      throw new Error('Unexpected account owner');
    const state = decodeMarket(m.data);
    // Standalone v1 markets predate tournament pools and are never opened here.
    if (state.version !== 2) throw new Error('Unsupported market version');
    if (!p || !p.owner.equals(this.program) || p.executable)
      throw new Error('Unexpected account owner');
    const prizes = decodePool(p.data);
    if (
      state.fixture !== fixture ||
      !state.pool?.equals(pool) ||
      state.bump !== bump ||
      prizes.bump !== poolBump ||
      prizes.tournament !== tournament ||
      ![state, prizes].every(
        (a) =>
          a.creator.equals(this.creator) &&
          a.collateral.equals(this.collateral),
      )
    )
      throw new Error('Fixture binding mismatch');
    return { market, pool, state, prizes, slot: context.slot };
  }
  async read(binding: MarketBinding) {
    const live = await this.readMarket(binding.fixture, binding.tournament);
    if (
      live &&
      !live.state.teams.every(
        (t, i) =>
          t === binding.teams[i] &&
          live.state.wallets[i].toBase58() === binding.wallets[i],
      )
    )
      throw new Error('Fixture binding mismatch');
    return live;
  }
  async position(outcomes: PublicKey[], slot: number, holder: PublicKey) {
    const mints = [this.collateral, ...outcomes];
    const accounts = await this.rpc.getMultipleAccountsInfo(
      mints.map((mint) => ata(holder, mint)),
      { minContextSlot: slot },
    );
    const [cash, yes, no] = accounts.map((account, index) =>
      account ? tokenAmount(account, mints[index], holder).toString() : '0',
    );
    return { cash, yes, no };
  }
  async teamShareQuote(
    live: NonNullable<Awaited<ReturnType<MarketClient['read']>>>,
    binding: MarketBinding,
    holder: PublicKey,
    members: string[],
  ) {
    const side = live.state.outcome === 'yes' ? 0 : 1;
    const index = members.indexOf(holder.toBase58());
    if (index < 0) return null;
    const n = members.length;
    const { authority, proof } = lineupCommitment(
      this.program,
      live.market,
      binding.teams[side],
      members,
      index,
    );
    if (!authority.equals(live.state.wallets[side]))
      throw new Error('Payout commitment mismatch');
    const bitmap = await this.rpc.getAccountInfo(authority, {
      minContextSlot: live.slot,
    });
    if (
      bitmap?.owner.equals(this.program) &&
      bitmap.data[index >> 3] & (1 << (index % 8))
    )
      return null;
    const allocation =
      (live.state.fees * BigInt(live.state.teamShareBps)) / 10000n;
    const net = allocation - allocation / 10n;
    const amount = net / BigInt(n) + BigInt(BigInt(index) < net % BigInt(n));
    if (!amount) return null;
    return { amount, n, index, authority, proof };
  }
  async teamClaimTransaction(
    binding: MarketBinding,
    holder: PublicKey,
    members: string[],
  ) {
    const live = await this.read(binding);
    if (
      !live ||
      !live.state.distributed ||
      live.state.phase !== 'settled' ||
      !['yes', 'no'].includes(live.state.outcome ?? '')
    )
      throw new TradeUnavailable('Team shares open after fee distribution');
    const quote = await this.teamShareQuote(live, binding, holder, members);
    if (!quote) {
      if (!members.includes(holder.toBase58()))
        throw new TradeUnavailable('This wallet was not in the winning lineup');
      throw new TradeUnavailable('Team share already claimed or no fee due');
    }
    const { amount, n, index, authority, proof } = quote;
    const count = Buffer.alloc(4);
    count.writeUInt32LE(proof.length);
    const block = await this.rpc.getLatestBlockhash({
      minContextSlot: live.slot,
    });
    const transaction = new Transaction({ feePayer: holder, ...block }).add(
      createAta(holder, holder, this.collateral),
      new TransactionInstruction({
        programId: this.program,
        data: Buffer.concat([Buffer.from([16, n, index]), count, ...proof]),
        keys: [
          meta(live.market, true),
          meta(holder, true, true),
          meta(authority, true),
          meta(ata(authority, this.collateral), true),
          meta(ata(holder, this.collateral), true),
          meta(SystemProgram.programId),
          meta(TOKEN),
        ],
      }),
    );
    return {
      amount,
      transaction,
      lastValidBlockHeight: block.lastValidBlockHeight,
    };
  }
  async refundableFees(market: PublicKey, holder: PublicKey, slot: number) {
    const info = await this.rpc.getAccountInfo(
      this.feeReceipt(market, holder),
      { minContextSlot: slot },
    );
    return this.feeAmount(info);
  }
  private feeAmount(info: AccountInfo<Buffer> | null) {
    if (!info) return 0n;
    if (!info.owner.equals(this.program) || info.data.length !== 8)
      throw new TradeUnavailable('Invalid trading fee receipt');
    return info.data.readBigUInt64LE();
  }
  private feeReceipt(market: PublicKey, trader: PublicKey) {
    return PublicKey.findProgramAddressSync(
      [Buffer.from('fees'), market.toBuffer(), trader.toBuffer()],
      this.program,
    )[0];
  }
  async claimTransaction(binding: MarketBinding, holder: PublicKey) {
    const live = await this.read(binding);
    if (!live || live.state.phase !== 'settled' || !live.state.outcome)
      throw new TradeUnavailable('Claims open after settlement');
    const { state, market, slot } = live;
    const voided = state.outcome === 'void';
    const sides = voided ? [0, 1] : [state.outcome === 'yes' ? 0 : 1];
    const positions = sides.map((side) => ata(holder, state.mints[side]));
    const receipt = this.feeReceipt(market, holder);
    const accounts = await this.rpc.getMultipleAccountsInfo(
      voided ? [...positions, receipt] : positions,
      { minContextSlot: slot },
    );
    const cash = ata(holder, this.collateral);
    const instructions: TransactionInstruction[] = [];
    let amount = 0n;
    for (const [i, side] of sides.entries()) {
      const account = accounts[i];
      if (!account) continue;
      const mint = state.mints[side];
      const tokens = tokenAmount(account, mint, holder);
      const value = voided ? tokens / 2n : tokens;
      if (!value) continue;
      amount += value;
      const data = Buffer.alloc(10);
      data[0] = 9;
      data[1] = side;
      data.writeBigUInt64LE(tokens, 2);
      instructions.push(
        new TransactionInstruction({
          programId: this.program,
          data,
          keys: [
            meta(market, true),
            meta(holder, false, true),
            meta(state.vault, true),
            meta(cash, true),
            meta(mint, true),
            meta(positions[i], true),
            meta(TOKEN),
          ],
        }),
      );
    }
    const fees = voided ? accounts[sides.length] : null;
    if (fees) {
      const refund = this.feeAmount(fees);
      if (refund) {
        amount += refund;
        instructions.push(
          new TransactionInstruction({
            programId: this.program,
            data: Buffer.from([11]),
            keys: [
              meta(market, true),
              meta(holder, false, true),
              meta(state.vault, true),
              meta(cash, true),
              meta(receipt, true),
              meta(TOKEN),
            ],
          }),
        );
      }
    }
    if (!amount)
      throw new TradeUnavailable(
        voided
          ? 'No refund available in this wallet'
          : 'No winning tokens to claim in this wallet',
      );
    const block = await this.rpc.getLatestBlockhash({ minContextSlot: slot });
    const transaction = new Transaction({ feePayer: holder, ...block }).add(
      createAta(holder, holder, this.collateral),
      ...instructions,
    );
    return {
      amount,
      transaction,
      lastValidBlockHeight: block.lastValidBlockHeight,
    };
  }
  async tradeTransaction(
    binding: MarketBinding,
    trader: PublicKey,
    order: Order,
    limit: bigint,
    expiry: bigint,
  ) {
    const live = await this.read(binding);
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (
      !live ||
      live.state.phase !== 'open' ||
      now >= live.state.cutoff ||
      expiry < now ||
      expiry > live.state.cutoff
    )
      throw new TradeUnavailable('Trading unavailable');
    const { market, state } = live,
      mint = state.mints[order.side === 'yes' ? 0 : 1],
      buy = order.direction === 'buy';
    const price = quote(state.reserves, state.feeBps, order);
    if (buy ? price.tokens < limit : price.tokens > limit)
      throw new TradeUnavailable('Quote exceeds token limit');
    const receipt = this.feeReceipt(market, trader);
    const data = Buffer.alloc(26);
    data[0] = buy ? 4 : 5;
    data[1] = order.side === 'yes' ? 0 : 1;
    data.writeBigUInt64LE(order.gross, 2);
    data.writeBigUInt64LE(u64(limit), 10);
    data.writeBigInt64LE(expiry, 18);
    const position = ata(trader, mint),
      cash = ata(trader, this.collateral);
    const block = await this.rpc.getLatestBlockhash({
      commitment: 'confirmed',
      minContextSlot: live.slot,
    });
    const transaction = new Transaction({ feePayer: trader, ...block });
    // A first trade or a transferred position can lack the receiving account.
    transaction.add(createAta(trader, trader, buy ? mint : this.collateral));
    transaction.add(
      new TransactionInstruction({
        programId: this.program,
        data,
        keys: [
          meta(market, true),
          meta(trader, true, true),
          meta(state.vault, true),
          meta(cash, true),
          meta(mint, true),
          meta(position, true),
          meta(receipt, true),
          meta(SystemProgram.programId),
          meta(TOKEN),
        ],
      }),
    );
    return {
      transaction,
      price,
      slot: live.slot,
      lastValidBlockHeight: block.lastValidBlockHeight,
    };
  }
}
