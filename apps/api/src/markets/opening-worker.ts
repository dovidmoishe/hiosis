import { ConflictException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PublicKey, Transaction } from '@solana/web3.js';
import type { DatabaseService } from '../../lib/db/database.service';
import { fixtureFunding } from '../../lib/db/schema';
import { publicEventVisible } from '../public/visibility';
import type { MarketsService } from './markets.service';
import type { OpeningChain } from './opening-chain';

type Db = Pick<DatabaseService['db'], 'execute'>;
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
        // Commit the reservation before the first possible funding broadcast.
        if (await this.process(row.id, row.tournament))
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

  private async process(id: string, tournament: string) {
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
      if (prior && !prior.signed_transaction) return false;
      const terms = await openingTerms(tx, id);
      const ready =
        terms?.active &&
        terms.enabled &&
        terms.due &&
        terms.opponents === 2 &&
        terms.lineups === 2;
      if (!prior && !ready) return false;
      const observation = await this.chain.observe(id, tournament);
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
            cutoff: terms.cutoff,
            lastHeight: 0,
          });
        return false;
      }
      if (prior && observation.height > prior.last_height) {
        await tx.execute(sql`delete from fixture_funding where match_id=${id}`);
        return false;
      }
      if (!ready) return false;
      const binding = await this.markets.binding(id, tx);
      if (!binding.acceptingTrades) return false;
      if (prior?.signed_transaction) {
        if (Number(prior.cutoff_seconds) !== terms.cutoff) return false;
        const txData = Transaction.from(
          Buffer.from(prior.signed_transaction, 'base64'),
        );
        const fund = txData.instructions.find((ix) => ix.data[0] === 14);
        const ids = Buffer.concat([
          ...binding.teams.map((t) =>
            Buffer.from(t.replaceAll('-', ''), 'hex'),
          ),
          ...binding.wallets.map((w) => new PublicKey(w).toBuffer()),
        ]);
        if (fund?.data.subarray(17, 113).equals(ids))
          await this.chain.broadcast(prior.signed_transaction);
        return false;
      }
      if (Number(terms.committed) + terms.seed > terms.budget) return false;
      const prepared = await this.chain.prepare(
        binding,
        terms.cutoff,
        terms.seed,
      );
      await tx.execute(
        sql`update market_automation set funding_issue=${prepared.issue ?? null} where tournament_id=${tournament}`,
      );
      if (!prepared.bytes) return false;
      await tx.insert(fixtureFunding).values({
        matchId: id,
        tournamentId: tournament,
        seed: terms.seed,
        cutoff: terms.cutoff,
        transaction: prepared.bytes,
        lastHeight: prepared.height,
      });
      return true;
    });
  }
}
