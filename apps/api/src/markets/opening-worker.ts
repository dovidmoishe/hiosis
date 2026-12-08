import { ConflictException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PublicKey, Transaction } from '@solana/web3.js';
import type { DatabaseService } from '../../lib/db/database.service';
import { fixtureFunding } from '../../lib/db/schema';
import { publicEventVisible } from '../public/visibility';
import type { MarketsService } from './markets.service';
import type { OpeningChain } from './opening-chain';

type Db = Pick<DatabaseService['db'], 'execute'>;
type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
type Opening = {
  opensAt: string;
  cutoff: number;
  due: boolean;
  active: boolean;
  enabled: boolean;
  opponents: number;
  lineups: number;
  seed: number;
  budget: number;
  committed: string;
  issue: string | null;
};

export async function openingTerms(db: Db, id: string) {
  const result = await db.execute<Opening>(sql`
    select m.scheduled_at - make_interval(hours=>a.lead_hours) as "opensAt",
      floor(extract(epoch from m.scheduled_at))::double precision as cutoff,
      clock_timestamp() >= m.scheduled_at - make_interval(hours=>a.lead_hours) as due,
      (m.started_at is null and m.state in ('scheduled','awaiting_attendance') and m.scheduled_at>clock_timestamp()
        and st.state in ('published','in_progress') and t.state not in ('cancelled','completed','archived')) as active,
      a.enabled, a.seed, a.budget, a.funding_issue as issue,
      (select coalesce(sum(f.seed),0)::text from fixture_funding f where f.tournament_id=t.id) as committed,
      (select count(distinct e.team_id)::int from match_participants p join entries e on e.id=p.entry_id and e.released_at is null where p.match_id=m.id and p.position in (1,2)) as opponents,
      (select count(*)::int from match_participants p join fixture_lineup_payouts l on l.participant_id=p.id where p.match_id=m.id and p.position in (1,2)) as lineups
    from matches m join tournaments t on t.id=m.tournament_id join stages st on st.id=m.stage_id
    join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id
    join market_automation a on a.tournament_id=t.id
    where m.id=${id} and m.scheduled_at is not null and st.format='single_elimination' and ${publicEventVisible}
      and exists(select 1 from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id
       where ds.match_id=m.id and dr.published_at is not null and dr.superseded_at is null)`);
  return result.rows[0];
}

export function openingNotice(terms?: Opening) {
  if (!terms?.active || !terms.enabled) return null;
  const { opensAt } = terms;
  if (!terms.due) return { opensAt, message: 'Scheduled to open' };
  if (terms.opponents !== 2)
    return { opensAt, message: 'Waiting for both opponents' };
  if (terms.lineups !== 2)
    return {
      opensAt,
      message: 'Waiting for locked lineups and player wallets',
    };
  if (Number(terms.committed) + terms.seed > terms.budget)
    return { opensAt, message: 'Waiting for tournament funding' };
  return { opensAt, message: terms.issue ?? 'Opening market' };
}

export class OpeningWorker {
  constructor(
    private readonly database: DatabaseService,
    private readonly markets: MarketsService,
    private readonly chain: Pick<
      OpeningChain,
      'observe' | 'prepare' | 'broadcast'
    >,
  ) {}

  async tick() {
    const candidates = await this.database.db.execute<{
      id: string;
      tournament: string;
    }>(sql`
      select m.id, m.tournament_id as tournament from matches m join market_automation a on a.tournament_id=m.tournament_id
      left join fixture_funding f on f.match_id=m.id
      where f.signed_transaction is not null or (f.match_id is null and a.enabled and m.started_at is null
        and m.state in ('scheduled','awaiting_attendance') and m.scheduled_at>now()
        and m.scheduled_at<=now()+make_interval(hours=>a.lead_hours))
      order by m.scheduled_at,m.id`);
    for (const row of candidates.rows) {
      try {
        await this.process(row.id, row.tournament);
      } catch (error) {
        if (!(
          error instanceof ConflictException ||
          error instanceof NotFoundException
        ))
          console.error(
            'Market opening will retry',
            row.id,
            error instanceof Error ? error.name : 'error',
          );
      }
    }
  }

  // Chain reads, pool creation and broadcasts happen outside the database
  // transaction. Each transaction only decides or commits the signed funding,
  // which is saved before its first broadcast.
  private async process(id: string, tournament: string) {
    const observation = await this.chain.observe(id, tournament);
    let claimed = false;
    const plan = await this.locked<
      | { broadcast: string }
      | {
          binding: Awaited<ReturnType<MarketsService['binding']>>;
          cutoff: number;
          seed: number;
        }
    >(id, tournament, async (tx, prior, terms) => {
      const ready = this.ready(terms);
      if (!prior && !ready) return null;
      if (observation.exists) {
        if (prior)
          await tx.execute(
            sql`update fixture_funding set signed_transaction=null where match_id=${id}`,
          );
        else
          await tx.insert(fixtureFunding).values({
            matchId: id,
            tournamentId: tournament,
            seed: 0,
            cutoff: terms!.cutoff,
            lastHeight: 0,
          });
        return null;
      }
      if (prior && observation.height > prior.last_height) {
        await tx.execute(sql`delete from fixture_funding where match_id=${id}`);
        return null;
      }
      if (!ready) return null;
      const binding = await this.markets.binding(id, tx);
      if (!binding.acceptingTrades) return null;
      if (prior) {
        if (Number(prior.cutoff_seconds) !== terms!.cutoff) return null;
        const txData = Transaction.from(
          Buffer.from(prior.signed_transaction!, 'base64'),
        );
        const fund = txData.instructions.find((ix) => ix.data[0] === 14);
        return fund?.data.subarray(17, 113).equals(identity(binding))
          ? { broadcast: prior.signed_transaction! }
          : null;
      }
      if (Number(terms!.committed) + terms!.seed > terms!.budget) return null;
      // One preparation per tournament at a time keeps the budget check honest.
      if (preparing.has(tournament)) return null;
      preparing.add(tournament);
      claimed = true;
      return { binding, cutoff: terms!.cutoff, seed: terms!.seed };
    }).catch((error: unknown) => {
      // A failed commit must not leave the tournament marked as preparing.
      if (claimed) preparing.delete(tournament);
      throw error;
    });
    if (!plan) return;
    if ('broadcast' in plan) return this.chain.broadcast(plan.broadcast);
    let bytes: string | null;
    try {
      const prepared = await this.chain.prepare(
        plan.binding,
        plan.cutoff,
        plan.seed,
      );
      bytes = await this.locked(id, tournament, async (tx, prior, terms) => {
        // Recheck the decision; anything that changed meanwhile waits a tick.
        if (
          prior ||
          !terms ||
          !this.ready(terms) ||
          terms.cutoff !== plan.cutoff ||
          terms.seed !== plan.seed ||
          Number(terms.committed) + terms.seed > terms.budget
        )
          return null;
        const binding = await this.markets.binding(id, tx);
        if (
          !binding.acceptingTrades ||
          !identity(binding).equals(identity(plan.binding))
        )
          return null;
        await tx.execute(
          sql`update market_automation set funding_issue=${prepared.issue ?? null} where tournament_id=${tournament}`,
        );
        if (!prepared.bytes) return null;
        await tx.insert(fixtureFunding).values({
          matchId: id,
          tournamentId: tournament,
          seed: terms.seed,
          cutoff: terms.cutoff,
          transaction: prepared.bytes,
          lastHeight: prepared.height,
        });
        return prepared.bytes;
      });
    } finally {
      preparing.delete(tournament);
    }
    if (bytes) await this.chain.broadcast(bytes);
  }

  private ready(terms?: Opening) {
    return !!(
      terms?.active &&
      terms.enabled &&
      terms.due &&
      terms.opponents === 2 &&
      terms.lineups === 2
    );
  }

  private locked<T>(
    id: string,
    tournament: string,
    work: (
      tx: Tx,
      prior:
        | {
            signed_transaction: string | null;
            last_height: number;
            cutoff_seconds: string;
          }
        | undefined,
      terms: Opening | undefined,
    ) => Promise<T | null>,
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select tournament_id from market_automation where tournament_id=${tournament} for update`,
      );
      await tx.execute(sql`select id from matches where id=${id} for update`);
      const {
        rows: [prior],
      } = await tx.execute<{
        signed_transaction: string | null;
        last_height: number;
        cutoff_seconds: string;
      }>(
        sql`select signed_transaction,last_height,cutoff_seconds from fixture_funding where match_id=${id}`,
      );
      if (prior && !prior.signed_transaction) return null;
      return work(tx, prior, await openingTerms(tx, id));
    });
  }
}

const preparing = new Set<string>();
const identity = (binding: { teams: string[]; wallets: string[] }) =>
  Buffer.concat([
    ...binding.teams.map((t) => Buffer.from(t.replaceAll('-', ''), 'hex')),
    ...binding.wallets.map((w) => new PublicKey(w).toBuffer()),
  ]);
