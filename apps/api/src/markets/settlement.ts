import { randomUUID } from 'node:crypto';
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import bs58 from 'bs58';
import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../lib/db/database.service';
import { acceptingTrades, type MarketsService } from './markets.service';
import { settlementResult, settlementStep } from './settlement-result';
import {
  MarketClient,
  meta,
  createAta,
  ata,
  signatureState,
  withTimeout,
  TOKEN,
} from './client';

type Db = Pick<DatabaseService['db'], 'execute'>;
type Live = NonNullable<Awaited<ReturnType<MarketClient['readMarket']>>>;
export type Intent = {
  action: 'closed' | 'proposed' | 'finalized' | 'distributed';
  signature: string;
  wire: string;
  height: number;
  market: string;
  tournament: string;
};

const required = [
  'MARKET_RPC_URL',
  'MARKET_PROGRAM_ID',
  'MARKET_CREATOR',
  'MARKET_TEST_USDC_MINT',
  'MARKET_CREATOR_KEY_FILE',
  'MARKET_REVIEWER_KEY_FILE',
] as const;
export function settlementConfig(env: NodeJS.ProcessEnv = process.env) {
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length)
    throw new Error(
      'Missing settlement worker configuration: ' + missing.join(', '),
    );
  const key = (name: (typeof required)[number]) => {
    try {
      return new PublicKey(env[name]!);
    } catch {
      throw new Error(name + ' must be a base58 Solana address');
    }
  };
  if (!/^https?:\/\//.test(env.MARKET_RPC_URL!))
    throw new Error('MARKET_RPC_URL must be an http(s) URL');
  return {
    rpcUrl: env.MARKET_RPC_URL!,
    program: key('MARKET_PROGRAM_ID'),
    creator: key('MARKET_CREATOR'),
    mint: key('MARKET_TEST_USDC_MINT'),
    creatorKeyFile: env.MARKET_CREATOR_KEY_FILE!,
    reviewerKeyFile: env.MARKET_REVIEWER_KEY_FILE!,
  };
}

const hasMarket = sql`(exists(select 1 from fixture_funding f where f.match_id=m.id)
  or (select count(*) from match_participants p where p.match_id=m.id and (exists(select 1 from fixture_payout_wallets w where w.participant_id=p.id) or exists(select 1 from fixture_lineup_payouts l where l.participant_id=p.id)))=2)`;
// A signed intent stays pending until an outcome row names its signature.
const unresolved = (id: unknown) =>
  sql`select a.after from audit_events a where a.resource_type='match' and a.resource_id=${id} and a.action='market.pending'
  and not exists(select 1 from audit_events b where b.resource_type='match' and b.resource_id=a.resource_id
    and b.action like 'market.%' and b.action<>'market.pending' and b.after->>'signature'=a.after->>'signature')`;

async function audit(
  db: Db,
  tournament: string,
  id: string,
  action: string,
  after: Record<string, unknown>,
) {
  await db.execute(sql`insert into audit_events(actor_kind,tournament_id,action,resource_type,resource_id,request_id,reason,after)
    values('system',${tournament},${'market.' + action},'match',${id},${randomUUID()},'Devnet settlement reconciliation',${JSON.stringify(after)}::jsonb)`);
}
async function pending(db: Db, id: string) {
  return (await db.execute<{ after: Intent }>(unresolved(id))).rows.map(
    (r) => r.after,
  );
}

async function limit<T>(
  items: T[],
  n: number,
  work: (item: T) => Promise<void>,
) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(n, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift())
        await work(item);
    }),
  );
}

// Decisions and signed intents are committed in short transactions. Broadcasts
// and confirmation waits happen afterwards, without database locks; a restart
// reuses the stored signature until it lands, fails or expires.
export class MarketSettlement {
  constructor(
    private readonly database: DatabaseService,
    private readonly markets: MarketsService,
    private readonly chain: MarketClient,
    private readonly creator: Keypair,
    private readonly reviewer: Keypair,
    private readonly waitMs = 60_000,
  ) {}

  // Closes every market whose fixture stopped accepting trades. All close
  // transactions are sent before any confirmation is awaited.
  async closePass(ids?: string[]) {
    const { db } = this.database;
    if (ids && !ids.length) return;
    const { rows } = await db.execute<{ id: string }>(sql`
      select m.id from matches m join tournaments t on t.id=m.tournament_id
      where not ${acceptingTrades} and ${hasMarket}
      ${
        ids
          ? sql`and m.id in (${sql.join(
              ids.map((id) => sql`${id}::uuid`),
              sql`,`,
            )})`
          : sql``
      }
      and not exists(select 1 from audit_events a where a.resource_type='match' and a.resource_id=m.id
        and a.action in ('market.closed','market.proposed','market.finalized','market.distributed'))
      and not exists(${unresolved(sql`m.id`)})`);
    const found = await Promise.all(
      rows.map(({ id }) =>
        this.markets
          .funded(id, this.chain, db, false)
          .then((market) => market && { id, ...market })
          .catch(() => null),
      ),
    );
    const open = found.filter(
      (f) =>
        f &&
        !f.binding.acceptingTrades &&
        ['funded', 'open', 'paused'].includes(f.live.state.phase) &&
        f.live.state.reviewer.equals(this.reviewer.publicKey),
    );
    if (!open.length) return;
    const block = await withTimeout(
      this.chain.rpc.getLatestBlockhash('finalized'),
    );
    const intents: { id: string; intent: Intent }[] = [];
    for (const f of open) {
      try {
        const intent = await db.transaction(async (tx) => {
          await tx.execute(
            sql`select id from matches where id=${f!.id} for update`,
          );
          if ((await pending(tx, f!.id)).length) return null;
          return this.commit(tx, f!.id, f!.binding.tournament, f!.live, block, {
            action: 'closed',
            instructions: [
              this.ix(f!.live, this.creator.publicKey, Buffer.from([3])),
            ],
          });
        });
        if (intent) intents.push({ id: f!.id, intent });
      } catch (error) {
        this.log('Market close retry', f!.id, error);
      }
    }
    await Promise.allSettled(intents.map(({ intent }) => this.send(intent)));
    // Confirmations finish in the background so a requested close is not queued behind them.
    for (const { id, intent } of intents) {
      const confirming = this.reconcile(id, intent, this.waitMs)
        .then(() => undefined)
        .catch((error) => this.log('Market close retry', id, error))
        .finally(() => this.confirming.delete(confirming));
      this.confirming.add(confirming);
    }
  }
  private readonly confirming = new Set<Promise<void>>();
  async drain() {
    await Promise.allSettled([...this.confirming]);
  }

  async settlePass(stopping: () => boolean = () => false) {
    const { rows } = await this.database.db.execute<{ id: string }>(sql`
      select m.id from matches m join tournaments t on t.id=m.tournament_id
      where not ${acceptingTrades} and ${hasMarket}
      and not exists(select 1 from audit_events a where a.resource_type='match' and a.resource_id=m.id and a.action='market.distributed')`);
    await limit(rows, 4, async ({ id }) => {
      if (stopping()) return;
      try {
        await this.settle(id);
      } catch (error) {
        this.log('Settlement retry', id, error);
      }
    });
  }

  private async settle(id: string) {
    const { db } = this.database;
    for (const intent of await pending(db, id))
      if (!(await this.reconcile(id, intent, 0))) return;
    const found = await this.markets.funded(id, this.chain, db, false);
    if (
      !found ||
      found.binding.acceptingTrades ||
      !found.live.state.reviewer.equals(this.reviewer.publicKey)
    )
      return;
    const { binding, live } = found;
    if (live.state.phase === 'settled' && live.state.distributed) {
      await audit(db, binding.tournament, id, 'distributed', {
        signature: null,
        market: live.market.toBase58(),
      });
      return;
    }
    const block = await withTimeout(
      this.chain.rpc.getLatestBlockhash('finalized'),
    );
    const intent = await db.transaction(async (tx) => {
      // Result verification and appeals also lock this match before writing.
      const [match] = (
        await tx.execute<{ state: string }>(
          sql`select state from matches where id=${id} for update`,
        )
      ).rows;
      if (!match || (await pending(tx, id)).length) return null;
      const plan = await this.plan(tx, id, match.state, live);
      return plan && this.commit(tx, id, binding.tournament, live, block, plan);
    });
    if (intent) await this.reconcile(id, intent, this.waitMs);
  }

  private async plan(
    tx: Db,
    id: string,
    matchState: string,
    live: Live,
  ): Promise<{
    action: Intent['action'];
    instructions: TransactionInstruction[];
    review?: boolean;
  } | null> {
    const s = live.state;
    const creator = this.creator.publicKey;
    if (s.phase === 'settled') {
      if (!s.outcome) return null;
      // The program ignores the team account for a void distribution.
      const winner =
        s.outcome === 'void'
          ? s.creator
          : s.wallets[s.outcome === 'yes' ? 0 : 1];
      return {
        action: 'distributed',
        instructions: [
          createAta(creator, winner, s.collateral),
          this.ix(live, creator, Buffer.from([10]), [
            meta(s.vault, true),
            meta(ata(s.creator, s.collateral), true),
            meta(ata(winner, s.collateral), true),
            meta(TOKEN),
            meta(live.pool, true),
            meta(live.prizes.vault, true),
          ]),
        ],
      };
    }
    if (['funded', 'open', 'paused'].includes(s.phase))
      return {
        action: 'closed',
        instructions: [this.ix(live, creator, Buffer.from([3]))],
      };
    const result = await settlementResult(tx, id, matchState, s);
    if (!result) return null;
    const step = settlementStep(
      s,
      result,
      BigInt(Math.floor(Date.now() / 1000)),
    );
    if (!step) return null;
    const payload = (tag: number) => {
      const b = Buffer.alloc(10);
      b[0] = tag;
      b[1] = step.side === 'void' ? 2 : step.side === 'yes' ? 0 : 1;
      b.writeBigUInt64LE(step.revision, 2);
      return b;
    };
    const reviewer = this.reviewer.publicKey;
    if (step.kind === 'finalize')
      return {
        action: 'finalized',
        instructions: [this.ix(live, reviewer, payload(8))],
        review: true,
      };
    return {
      action: 'proposed',
      instructions: [
        ...(step.hold ? [this.ix(live, reviewer, Buffer.from([7]))] : []),
        this.ix(live, creator, payload(6)),
      ],
      review: step.hold,
    };
  }

  private async commit(
    tx: Db,
    id: string,
    tournament: string,
    live: Live,
    block: { blockhash: string; lastValidBlockHeight: number },
    plan: {
      action: Intent['action'];
      instructions: TransactionInstruction[];
      review?: boolean;
    },
  ) {
    const transaction = new Transaction({
      feePayer: this.creator.publicKey,
      ...block,
    }).add(...plan.instructions);
    transaction.sign(
      ...(plan.review ? [this.creator, this.reviewer] : [this.creator]),
    );
    const intent: Intent = {
      action: plan.action,
      signature: bs58.encode(transaction.signature!),
      wire: transaction.serialize().toString('base64'),
      height: block.lastValidBlockHeight,
      market: live.market.toBase58(),
      tournament,
    };
    await audit(tx, tournament, id, 'pending', intent);
    return intent;
  }

  private async send(intent: Intent) {
    try {
      await withTimeout(
        this.chain.rpc.sendRawTransaction(Buffer.from(intent.wire, 'base64'), {
          preflightCommitment: 'confirmed',
          maxRetries: 0,
        }),
      );
    } catch {
      // A rejected or duplicate broadcast is resolved by its signature status.
    }
  }

  // Returns true once the intent has a recorded outcome.
  private async reconcile(id: string, intent: Intent, waitMs: number) {
    const { rpc } = this.chain;
    let state = await signatureState(rpc, intent.signature, intent.height);
    if (state === 'pending') {
      await this.send(intent);
      state = await signatureState(
        rpc,
        intent.signature,
        intent.height,
        waitMs,
      );
    }
    if (state === 'pending') return false;
    const after = { signature: intent.signature, market: intent.market };
    await audit(
      this.database.db,
      intent.tournament,
      id,
      state === 'finalized' ? intent.action : state,
      state === 'finalized' ? after : { ...after, action: intent.action },
    );
    return true;
  }

  private ix(
    live: Live,
    actor: PublicKey,
    data: Buffer,
    rest: ReturnType<typeof meta>[] = [],
  ) {
    return new TransactionInstruction({
      programId: this.chain.program,
      keys: [meta(live.market, true), meta(actor, false, true), ...rest],
      data,
    });
  }

  private log(message: string, id: string, error: unknown) {
    console.error(
      message,
      id,
      error instanceof Error ? error.message : 'failed',
    );
  }
}
