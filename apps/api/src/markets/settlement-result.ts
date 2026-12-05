import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../lib/db/database.service';

export async function settlementResult(
  tx: Pick<DatabaseService['db'], 'execute'>,
  id: string,
  matchState: string,
  current: { outcome: string | null; revision: bigint },
) {
  if (matchState === 'cancelled') {
    const cancellation =
      await tx.execute(sql`select 1 from audit_events a join matches m on m.tournament_id=a.resource_id
      where a.action='operations.cancel' and a.actor_kind='user'
      and a.resource_type='tournament' and m.id=${id} and m.state='cancelled'
      and a.after->>'matchId'=${id} and a.after->>'state'='cancelled'
      and not exists(select 1 from disputes where tournament_id=a.resource_id
        and state in ('open','under_review','escalated'))
      and not exists(select 1 from result_revisions where match_id=${id}
        and state in ('draft','submitted','verified')) limit 1`);
    if (!cancellation.rows.length) return null;
    // Rechecking a proposed void must preserve its review window.
    return {
      side: 'void' as const,
      revision:
        current.outcome === 'void' ? current.revision : current.revision + 1n,
    };
  }
  if (matchState !== 'completed') return null;
  const verified = await tx.execute<{ revision: number; position: number }>(sql`
    select r.revision,p.position from result_revisions r join matches m on m.id=r.match_id
    join rule_versions v on v.id=r.rule_version_id join stages st on st.id=m.stage_id
    join result_scores rs on rs.result_revision_id=r.id join match_participants p on p.id=rs.participant_id and p.match_id=m.id
    where r.match_id=${id} and m.state='completed' and r.state='verified' and r.verified_by is not null
    and st.state not in ('paused','cancelled') and rs.outcome='win'
    and coalesce((v.rules->>'appealMinutes')::int,30)>=1
    and now() >= r.verified_at + make_interval(mins=>coalesce((v.rules->>'appealMinutes')::int,30))
    and not exists(select 1 from disputes d where d.tournament_id=r.tournament_id and d.state in ('open','under_review','escalated'))
    and not exists(select 1 from result_revisions newer where newer.match_id=m.id and newer.revision>r.revision and newer.state<>'rejected')`);
  if (verified.rows.length !== 1) return null;
  const { revision, position } = verified.rows[0];
  if (position !== 1 && position !== 2) return null;
  return {
    side: position === 1 ? ('yes' as const) : ('no' as const),
    revision: BigInt(revision),
  };
}
