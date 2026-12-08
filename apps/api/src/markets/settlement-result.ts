import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../lib/db/database.service';

type Side = 'yes' | 'no' | 'void';

// An audited staff decision cancelled the fixture: a match cancellation, a
// draw replacement that listed it, a replay ordered by a result correction, or
// a cancelled tournament. Requires alias m for the match.
const cancelledBy = sql`exists(select 1 from audit_events a where a.actor_kind='user' and (
  (a.action='operations.cancel' and a.resource_type='tournament' and a.resource_id=m.tournament_id
    and a.after->>'matchId'=m.id::text and a.after->>'state'='cancelled')
  or (a.action='operations.draw_replaced' and a.resource_type='tournament' and a.resource_id=m.tournament_id
    and a.after->'impact'->'matches' @> jsonb_build_array(jsonb_build_object('id',m.id::text)))
  or (a.action='result.replay_ordered' and a.resource_type='result' and a.resource_id=m.id)
  or (a.action='competition.cancel' and a.resource_type='tournament' and a.resource_id=m.tournament_id
    and exists(select 1 from tournaments t where t.id=m.tournament_id and t.state='cancelled'))))`;

export async function settlementResult(
  tx: Pick<DatabaseService['db'], 'execute'>,
  id: string,
  matchState: string,
  current: { outcome: string | null; revision: bigint; phase?: string },
) {
  if (matchState === 'cancelled') {
    const cancellation =
      await tx.execute(sql`select 1 from matches m where m.id=${id} and m.state='cancelled' and ${cancelledBy}
      and not exists(select 1 from disputes where tournament_id=m.tournament_id
        and state in ('open','under_review','escalated'))
      and not exists(select 1 from result_revisions where match_id=${id}
        and state in ('draft','submitted','verified')) limit 1`);
    if (!cancellation.rows.length) return null;
    // Rechecking a proposed void must preserve its review window. A void held
    // for review needs a fresh proposal.
    return {
      side: 'void' as const,
      revision:
        current.outcome === 'void' && current.phase !== 'under_review'
          ? current.revision
          : current.revision + 1n,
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

export type SettlementStep =
  | { kind: 'propose'; side: Side; revision: bigint; hold: boolean }
  | { kind: 'finalize'; side: Side; revision: bigint }
  | null;

// The on-chain revision only has to increase. It can run ahead of the result
// revision after a held proposal is re-proposed, so a matching outcome at an
// equal or later chain revision is final once its review window has passed.
export function settlementStep(
  chain: {
    phase: string;
    outcome: string | null;
    revision: bigint;
    reviewUntil: bigint;
  },
  result: { side: Side; revision: bigint },
  now: bigint,
): SettlementStep {
  const next =
    result.revision > chain.revision ? result.revision : chain.revision + 1n;
  if (chain.phase === 'closed' || chain.phase === 'under_review')
    return { kind: 'propose', side: result.side, revision: next, hold: false };
  if (chain.phase !== 'proposed') return null;
  if (chain.outcome !== result.side || result.revision > chain.revision)
    return { kind: 'propose', side: result.side, revision: next, hold: true };
  if (now < chain.reviewUntil) return null;
  return { kind: 'finalize', side: result.side, revision: chain.revision };
}
