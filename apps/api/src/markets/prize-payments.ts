import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import bs58 from 'bs58';
import { eq, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../lib/db/database.service';
import { tournamentPrizePayments as payments } from '../../lib/db/schema';
import { STAFF_LOCK } from '../admin/staff.service';
import {
  MarketClient,
  ata,
  createAta,
  decodePool,
  meta,
  TOKEN,
  withTimeout,
} from './client';

type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
type Recipient = { position: number; team: string; wallet: string };
type Ranking = { position: number; team: string; wallet: string | null };
export function prizeRecipients(rows: Ranking[]): Recipient[] | string {
  if (!rows.length) return 'Waiting for ranked teams';
  if (
    rows.length > 5 ||
    rows.some(
      (r, i) =>
        r.position !== i + 1 && !(i > 0 && r.position === rows[i - 1].position),
    ) ||
    new Set(rows.map((r) => r.team)).size !== rows.length
  )
    return 'Resolve shared or incomplete top-five placements';
  const result: Recipient[] = [];
  for (const row of rows) {
    if (!row.wallet) return 'Ready team-owner wallets required';
    try {
      if (!PublicKey.isOnCurve(row.wallet)) return 'Invalid team-owner wallet';
    } catch {
      return 'Invalid team-owner wallet';
    }
    result.push({ ...row, wallet: row.wallet });
  }
  if (new Set(result.map((r) => r.wallet)).size !== rows.length)
    return 'Distinct team-owner wallets required';
  return result;
}

// Equal placements can occupy adjacent prize slots when ordering cannot affect
// the transfer. First place also receives integer rounding dust.
export function prizeTieNeedsReview(ranked: Recipient[], shares: number[]) {
  return ranked.some(
    (r, i) =>
      i > 0 &&
      r.position === ranked[i - 1].position &&
      (r.position === 1 || shares[i] !== shares[i - 1]),
  );
}

export function prizeTransaction(
  chain: MarketClient,
  reviewer: PublicKey,
  pool: PublicKey,
  snapshot: string,
  ranked: Recipient[],
) {
  if (!ranked.length || ranked.length > 5)
    throw new RangeError('Expected one to five recipients');
  const unused = 5 - ranked.length;
  const { creator, collateral } = chain;
  const owners = ranked.map((r) => new PublicKey(r.wallet));
  const uuid = (s: string) => Buffer.from(s.replaceAll('-', ''), 'hex');
  return new Transaction({ feePayer: creator }).add(
    ...owners.map((owner) => createAta(creator, owner, collateral)),
    new TransactionInstruction({
      programId: chain.program,
      keys: [
        meta(pool, true),
        meta(creator, true, true),
        meta(reviewer, false, true),
        meta(ata(pool, collateral), true),
        ...owners.map((o) => meta(ata(o, collateral), true)),
        meta(TOKEN),
      ],
      data: Buffer.concat([
        Buffer.from([15]),
        uuid(snapshot),
        ...ranked.map((r) => uuid(r.team)),
        Buffer.alloc(unused * 16),
        ...owners.map((o) => o.toBuffer()),
        Buffer.alloc(unused * 32),
      ]),
    }),
  );
}

export async function prizeStandings(tx: Pick<Tx, 'execute'>, id: string) {
  const {
    rows: [snapshot],
  } = await tx.execute<{ id: string }>(sql`
    select ss.id from standing_snapshots ss join tournaments t on t.id=ss.tournament_id
    where t.id=${id} and t.state in ('completed','archived') and ss.stage_id is null and ss.final
    and ss.published_at is not null and ss.superseded_at is null
    and not exists(select 1 from stages where tournament_id=t.id and state='paused')
    and not exists(select 1 from disputes where tournament_id=t.id and state in ('open','under_review','escalated'))
    and exists(select 1 from standing_sources where snapshot_id=ss.id)
    and not exists(select 1 from result_revisions r where r.tournament_id=t.id and
      (r.state in ('draft','submitted') or (r.state='verified' and not exists(select 1 from standing_sources x where x.snapshot_id=ss.id and x.result_revision_id=r.id))))
    and not exists(select 1 from standing_sources x join result_revisions r on r.id=x.result_revision_id join rule_versions v on v.id=r.rule_version_id
      where x.snapshot_id=ss.id and (r.state<>'verified' or r.verified_by is null or r.verified_at is null
        or coalesce((v.rules->>'appealMinutes')::int,30)<1 or now()<r.verified_at+make_interval(mins=>coalesce((v.rules->>'appealMinutes')::int,30))))`);
  if (!snapshot)
    return 'Waiting for final standings, verified results and closed appeal windows';
  const { rows } = await tx.execute<Ranking>(sql`
    select r.position,tm.id as team, (select case when count(*)=1 then min(a.address) end
      from wallet_accounts a join wallets w on w.id=a.wallet_id where w.user_id=tm.owner_id and w.purpose='embedded_identity'
      and w.state='ready' and a.chain_namespace='solana' and a.chain_reference='devnet') as wallet
    from standing_rows r join entries e on e.id=r.entry_id and e.tournament_id=r.tournament_id join teams tm on tm.id=e.team_id
    where r.snapshot_id=${snapshot.id} and r.position<=5 order by r.position,tm.id for share of tm`);
  if (rows.length > 0 && rows.length < 5) {
    const {
      rows: [field],
    } = await tx.execute<{ total: number }>(
      sql`select count(*)::int as total from entries where tournament_id=${id}`,
    );
    if (field.total !== rows.length)
      return 'Waiting for complete final placements';
  }
  const recipients = prizeRecipients(rows);
  return typeof recipients === 'string'
    ? recipients
    : { snapshot: snapshot.id, recipients };
}

export class PrizePaymentWorker {
  constructor(
    private readonly database: DatabaseService,
    private readonly chain: MarketClient,
    private readonly creator: Keypair,
    private readonly reviewer: Keypair,
  ) {}
  async tick() {
    const { rows } = await this.database.db.execute<{ id: string }>(sql`
      select t.id from tournaments t left join tournament_prize_payments p on p.tournament_id=t.id
      where p.status='signed' or (t.state in ('completed','archived') and coalesce(p.status,'waiting')='waiting'
      and (exists(select 1 from fixture_funding f where f.tournament_id=t.id)
        or exists(select 1 from audit_events a where a.tournament_id=t.id and a.action='market.distributed')))`);
    for (const { id } of rows) {
      try {
        await this.step(id);
      } catch (e) {
        console.error(
          'Tournament payout retry',
          id,
          e instanceof Error ? e.message : 'failed',
        );
      }
    }
  }
  // Result publication, reviews and tournament operations share STAFF_LOCK, so
  // it is only held to read standings and to commit a decision. Chain reads
  // and broadcasts happen between those short transactions.
  private async step(id: string) {
    const { chain } = this,
      { rpc } = chain,
      [pool, bump] = chain.addresses(id, id).pool;
    const { prior, standings } = await this.database.db.transaction(
      async (tx) => {
        await tx.execute(STAFF_LOCK);
        const [prior] = await tx
          .select()
          .from(payments)
          .where(eq(payments.tournamentId, id));
        return { prior, standings: await prizeStandings(tx, id) };
      },
    );
    if (prior?.status === 'paid' || prior?.status === 'review') return;
    // Commits only if the payment row is unchanged since it was read and, when
    // given, the current standings still satisfy the decision.
    const save = (
      data: Omit<typeof payments.$inferInsert, 'tournamentId'>,
      still?: (current: Awaited<ReturnType<typeof prizeStandings>>) => boolean,
    ) =>
      this.database.db.transaction(async (tx) => {
        await tx.execute(STAFF_LOCK);
        const [current] = await tx
          .select()
          .from(payments)
          .where(eq(payments.tournamentId, id))
          .for('update');
        if (
          current?.status !== prior?.status ||
          current?.signature !== prior?.signature ||
          (still && !still(await prizeStandings(tx, id)))
        )
          return false;
        await tx
          .insert(payments)
          .values({ tournamentId: id, ...data })
          .onConflictDoUpdate({ target: payments.tournamentId, set: data });
        return true;
      });
    const wait = async (reason: string) => {
      if (prior?.reason !== reason || prior.status !== 'waiting')
        await save({
          status: 'waiting',
          reason,
          signature: null,
          wire: null,
          lastHeight: null,
          recipients: null,
          snapshotId: null,
          amounts: null,
        });
    };
    if (typeof standings === 'string' && prior?.status !== 'signed')
      return wait(standings);
    const epoch = await withTimeout(rpc.getEpochInfo('finalized'));
    const info = await withTimeout(
      rpc.getAccountInfo(pool, {
        commitment: 'finalized',
        minContextSlot: epoch.absoluteSlot,
      }),
    );
    if (!info || !info.owner.equals(chain.program))
      throw new Error('Tournament pool unavailable');
    const state = decodePool(info.data);
    if (
      state.tournament !== id ||
      state.bump !== bump ||
      !state.creator.equals(this.creator.publicKey) ||
      !state.reviewer.equals(this.reviewer.publicKey) ||
      !state.collateral.equals(chain.collateral) ||
      !state.vault.equals(ata(pool, chain.collateral))
    )
      throw new Error('Tournament pool binding mismatch');
    if (state.paid) {
      if (
        !prior?.signature ||
        !prior.recipients ||
        state.snapshot !== prior.snapshotId
      ) {
        await save({
          status: 'review',
          reason: 'Pool already paid; reconcile the external payment',
          wire: null,
        });
        return;
      }
      const receipt = await withTimeout(
        rpc.getParsedTransaction(prior.signature, {
          commitment: 'finalized',
          maxSupportedTransactionVersion: 0,
        }),
      );
      if (!receipt?.meta) {
        // The stored payment can no longer land, so another transaction paid.
        if (
          epoch.blockHeight !== undefined &&
          prior.lastHeight !== null &&
          epoch.blockHeight > prior.lastHeight
        ) {
          await save({
            status: 'review',
            reason: 'Pool paid without the stored payment; reconcile it',
            wire: null,
          });
          return;
        }
        throw new Error('Waiting for finalized payment receipt');
      }
      if (receipt.meta.err) {
        await save({
          status: 'review',
          reason: 'Pool paid by a different transaction',
          wire: null,
        });
        return;
      }
      const balances = (
        which: 'preTokenBalances' | 'postTokenBalances',
        index: number,
      ) =>
        receipt.meta?.[which]?.find(
          (t) =>
            t.accountIndex === index && t.mint === chain.collateral.toBase58(),
        )?.uiTokenAmount.amount;
      const delta = (address: PublicKey) => {
        const index = receipt.transaction.message.accountKeys.findIndex((k) =>
          k.pubkey.equals(address),
        );
        if (index < 0 || !balances('postTokenBalances', index))
          throw new Error('Incomplete prize balance receipt');
        return (
          BigInt(balances('postTokenBalances', index)!) -
          BigInt(balances('preTokenBalances', index) ?? '0')
        );
      };
      const total = -delta(state.vault);
      const amounts = prior.recipients.map((r) =>
        delta(ata(new PublicKey(r.wallet), chain.collateral)),
      );
      const weights = state.shares.slice(0, amounts.length);
      const denominator = BigInt(weights.reduce((a, b) => a + b, 0));
      const expected = weights.map((b) => (total * BigInt(b)) / denominator);
      expected[0] = total - expected.slice(1).reduce((a, b) => a + b, 0n);
      if (amounts.some((v, i) => v !== expected[i]))
        throw new Error('Tournament prize balance mismatch');
      await save({
        status: 'paid',
        reason: null,
        wire: null,
        amounts: amounts.map(String),
      });
      return;
    }
    if (prior?.status === 'signed') {
      if (epoch.blockHeight === undefined)
        throw new Error('Finalized block height unavailable');
      if (epoch.blockHeight > prior.lastHeight!)
        return wait('Refreshing expired payment');
      if (
        typeof standings === 'string' ||
        state.pending !== 0n ||
        prizeTieNeedsReview(standings.recipients, state.shares) ||
        !sameStandings(standings, {
          snapshot: prior.snapshotId!,
          recipients: prior.recipients ?? [],
        })
      )
        return;
      // The stored signature is reused until it lands or expires.
      await withTimeout(
        rpc.sendRawTransaction(Buffer.from(prior.wire!, 'base64'), {
          preflightCommitment: 'confirmed',
          maxRetries: 0,
        }),
      );
      return;
    }
    if (typeof standings === 'string') return wait(standings);
    if (prizeTieNeedsReview(standings.recipients, state.shares))
      return wait('A shared placement has different prize amounts');
    if (state.pending !== 0n)
      return wait('Waiting for fixture fee distributions');
    const balance = await withTimeout(
      rpc.getTokenAccountBalance(state.vault, 'finalized'),
    );
    if (BigInt(balance.value.amount) === 0n)
      return wait('No prize funds to distribute');
    const block = await withTimeout(rpc.getLatestBlockhash('finalized'));
    const payment = prizeTransaction(
      chain,
      this.reviewer.publicKey,
      pool,
      standings.snapshot,
      standings.recipients,
    );
    payment.recentBlockhash = block.blockhash;
    payment.sign(this.creator, this.reviewer);
    const wire = payment.serialize().toString('base64');
    // The signed payment is committed before its first broadcast.
    const saved = await save(
      {
        status: 'signed',
        snapshotId: standings.snapshot,
        recipients: standings.recipients,
        signature: bs58.encode(payment.signature!),
        wire,
        lastHeight: block.lastValidBlockHeight,
        reason: null,
      },
      (current) =>
        typeof current !== 'string' && sameStandings(current, standings),
    );
    if (saved)
      await withTimeout(
        rpc.sendRawTransaction(Buffer.from(wire, 'base64'), {
          preflightCommitment: 'confirmed',
          maxRetries: 0,
        }),
      );
  }
}

function sameStandings(
  a: { snapshot: string; recipients: Recipient[] },
  b: { snapshot: string; recipients: Recipient[] },
) {
  return (
    a.snapshot === b.snapshot &&
    a.recipients.length === b.recipients.length &&
    a.recipients.every(
      (r, i) =>
        r.team === b.recipients[i].team &&
        r.wallet === b.recipients[i].wallet &&
        r.position === b.recipients[i].position,
    )
  );
}
