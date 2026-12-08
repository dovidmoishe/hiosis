import { broadcastConfig } from '../broadcast/livekit.gateway';
import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, desc, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import * as s from '../../lib/db/schema';
import { BroadcastService } from '../broadcast/broadcast.service';
import { publicEventVisible, publicLiveStream } from './visibility';
export type PublicFilters = {
  query?: string;
  gameId?: string;
  category?: string;
  status?: string;
  offset?: number;
};
const publicRules = [
  'waitingList',
  'offerHours',
  'noShowMinutes',
  'appealMinutes',
  'drawMethod',
  'tieBreaker',
  'byes',
  'teamsPerHeat',
  'advance',
  'matchesPerStage',
  'placementPoints',
  'allowEmergencySubstitutions',
  'maxEmergencySubstitutions',
  'broadcastRequired',
  'independentVerification',
  'disqualificationRule',
  'issuerName',
  'achievementTypes',
];
const publicRequirements = [
  'schemaVersion',
  'mode',
  'minAccountAgeDays',
  'profileComplete',
  'confirmedHandle',
  'minVerifiedMatches',
  'minActivityPoints',
  'pointsPerMatch',
  'minActiveMembers',
  'activeWithinDays',
  'categories',
  'qualifierMode',
];
function pick(data: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(
    keys
      .filter((k) => Object.hasOwn(data, k))
      .map((k) => [
        k,
        Array.isArray(data[k])
          ? data[k]
              .filter((v) => ['string', 'number', 'boolean'].includes(typeof v))
              .slice(0, 100)
          : ['string', 'number', 'boolean'].includes(typeof data[k])
            ? data[k]
            : null,
      ]),
  );
}
@Injectable()
export class PublicService {
  constructor(
    private readonly database: DatabaseService,
    private readonly broadcast: BroadcastService,
  ) {}
  private broadcastConfigured() {
    try {
      broadcastConfig();
      return true;
    } catch {
      return false;
    }
  }
  async season(id: string) {
    const [season] = await this.database.db
      .select({
        id: s.seasons.id,
        name: s.seasons.name,
        gameId: s.games.id,
        gameName: s.games.name,
        startsAt: s.seasons.startsAt,
        endsAt: s.seasons.endsAt,
        archivedAt: s.seasons.archivedAt,
      })
      .from(s.seasons)
      .innerJoin(s.games, eq(s.games.id, s.seasons.gameId))
      .where(eq(s.seasons.id, id));
    if (!season) throw new NotFoundException('Season not found');
    const events = (
      await this.database.db.execute<{ id: string }>(
        sql`select t.id from tournaments t join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where t.season_id=${id} and t.category='official' and ${publicEventVisible} order by t.starts_at,t.id limit 100`,
      )
    ).rows;
    if (!events.length)
      throw new NotFoundException('Published season not found');
    const competitions = [] as {
      event: PublicEvent;
      standings: Awaited<ReturnType<PublicService['standings']>>;
    }[];
    for (const event of events) {
      const data = await this.event(event.id);
      competitions.push({ event: data.event, standings: data.standings });
    }
    return { season, competitions };
  }
  async discover(i: PublicFilters = {}, limit = 12) {
    const live = sql`${this.broadcastConfigured()} and exists(select 1 from matches m join stream_sessions ss on ss.match_id=m.id where m.tournament_id=t.id and ${publicLiveStream})`;
    const status =
      i.status === 'live'
        ? live
        : i.status === 'upcoming'
          ? sql`t.state not in ('completed','archived','cancelled') and t.starts_at>clock_timestamp()`
          : i.status === 'completed'
            ? sql`t.state in ('completed','archived')`
            : i.status === 'cancelled'
              ? sql`t.state='cancelled'`
              : sql`true`;
    const items = (
      await this.database.db.execute<PublicEvent>(
        sql`select t.id,t.name,t.description,t.category,t.state,t.game_id as "gameId",g.name as "gameName",case when t.category='official' then 'Immortalz Gaming' when t.category='publisher' then o.name when u.anonymised_at is null and u.disabled_at is null then u.display_name else 'Community organiser' end as organiser,t.starts_at as "startsAt",t.ends_at as "endsAt",t.registration_opens_at as "registrationOpensAt",t.registration_closes_at as "registrationClosesAt",t.participant_lock_at as "participantLockAt",t.capacity,t.season_id as "seasonId",(select count(*)::int from entries e where e.tournament_id=t.id and e.released_at is null) as "teamCount",${live} as live from tournaments t join games g on g.id=t.game_id join users u on u.id=t.owner_id left join organisations o on o.id=t.organisation_id where ${publicEventVisible} and ${status} and (${i.gameId ?? null}::uuid is null or t.game_id=${i.gameId ?? null}::uuid) and (${i.category ?? null}::text is null or t.category::text=${i.category ?? null}) and (${i.query?.trim() ?? ''}='' or strpos(lower(t.name||' '||g.name),lower(${i.query?.trim() ?? ''}))>0) order by ${live} desc,case when t.state in ('completed','archived','cancelled') then 1 else 0 end,case when t.state not in ('completed','archived','cancelled') then t.starts_at end asc,t.starts_at desc,t.id limit ${limit + 1} offset ${i.offset ?? 0}`,
      )
    ).rows;
    const games = (
      await this.database.db.execute<{ id: string; name: string }>(
        sql`select distinct g.id,g.name from tournaments t join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where ${publicEventVisible} order by g.name,g.id`,
      )
    ).rows;
    return {
      items: items.slice(0, limit),
      hasMore: items.length > limit,
      offset: i.offset ?? 0,
      games,
    };
  }
  async event(id: string, matchId?: string) {
    const [event] = (
      await this.database.db.execute<PublicEvent>(
        sql`select t.id,t.name,t.description,t.category,t.state,t.game_id as "gameId",g.name as "gameName",case when t.category='official' then 'Immortalz Gaming' when t.category='publisher' then o.name when u.anonymised_at is null and u.disabled_at is null then u.display_name else 'Community organiser' end as organiser,t.starts_at as "startsAt",t.ends_at as "endsAt",t.registration_opens_at as "registrationOpensAt",t.registration_closes_at as "registrationClosesAt",t.participant_lock_at as "participantLockAt",t.capacity,t.season_id as "seasonId",(select count(*)::int from entries e where e.tournament_id=t.id and e.released_at is null) as "teamCount",false as live from tournaments t join games g on g.id=t.game_id join users u on u.id=t.owner_id left join organisations o on o.id=t.organisation_id where t.id=${id} and ${publicEventVisible}`,
      )
    ).rows;
    if (!event) throw new NotFoundException('Tournament not found');
    const [rule] = await this.database.db
      .select({
        id: s.ruleVersions.id,
        revision: s.ruleVersions.revision,
        eligibilityPolicyId: s.ruleVersions.eligibilityPolicyId,
        format: s.ruleVersions.format,
        rosterMin: s.ruleVersions.rosterMin,
        rosterMax: s.ruleVersions.rosterMax,
        lineupSize: s.ruleVersions.lineupSize,
        rules: s.ruleVersions.rules,
      })
      .from(s.ruleVersions)
      .where(
        and(
          eq(s.ruleVersions.tournamentId, id),
          isNotNull(s.ruleVersions.publishedAt),
        ),
      )
      .orderBy(desc(s.ruleVersions.revision))
      .limit(1);
    if (!rule) throw new NotFoundException('Published rules not found');
    const [policy] = await this.database.db
      .select({ requirements: s.eligibilityPolicies.requirements })
      .from(s.eligibilityPolicies)
      .where(
        and(
          eq(s.eligibilityPolicies.id, rule.eligibilityPolicyId),
          isNotNull(s.eligibilityPolicies.publishedAt),
        ),
      );
    if (!policy)
      throw new NotFoundException('Published eligibility policy not found');
    const qualifierIds = Array.isArray(policy.requirements.qualifierIds)
      ? policy.requirements.qualifierIds
          .filter(
            (v): v is string =>
              typeof v === 'string' &&
              /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                v,
              ),
          )
          .slice(0, 100)
      : [];
    const qualifiers =
      matchId || !qualifierIds.length
        ? []
        : (
            await this.database.db.execute<{ id: string; name: string }>(
              sql`select t.id,t.name from tournaments t join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where t.id in (${sql.join(
                qualifierIds.map((q) => sql`${q}`),
                sql`,`,
              )}) and t.game_id=${event.gameId} and ${publicEventVisible} order by t.name,t.id`,
            )
          ).rows;
    const participants = matchId
      ? []
      : (
          await this.database.db.execute<{
            entryId: string;
            teamId: string;
            name: string;
            progression: string;
          }>(
            sql`select e.id as "entryId",tm.id as "teamId",tm.name,case when e.released_at is not null then 'withdrawn' else coalesce((select pe.state::text from progression_events pe join result_revisions rr on rr.id=pe.source_result_id join rule_versions rv on rv.id=rr.rule_version_id where pe.entry_id=e.id and pe.superseded_at is null and rr.state='verified' and rv.published_at is not null and exists(select 1 from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id where ds.match_id=rr.match_id and dr.published_at is not null) order by pe.created_at desc,pe.id desc limit 1),'pending') end as progression from entries e join teams tm on tm.id=e.team_id where e.tournament_id=${id} order by tm.name,e.id`,
          )
        ).rows;
    const schedule = await this.schedule(id, matchId);
    const standings = matchId ? null : await this.standings(id);
    return {
      event: { ...event, live: schedule.items.some((m) => m.live) },
      rules: { ...rule, rules: pick(rule.rules, publicRules) },
      requirements: {
        ...pick(policy.requirements, publicRequirements),
        qualifiers,
      },
      organiser: event.organiser,
      participants,
      schedule,
      standings,
    };
  }
  async schedule(id: string, matchId?: string) {
    const items = (
      await this.database.db.execute<PublicMatch>(
        sql`select m.id,m.ordinal,m.state,m.version,m.scheduled_at as "scheduledAt",m.scheduled_end_at as "scheduledEndAt",st.id as "stageId",st.name as "stageName",st.ordinal as "stageOrdinal",st.format,(${this.broadcastConfigured()} and exists(select 1 from stream_sessions ss where ss.match_id=m.id and ${publicLiveStream})) as live,exists(select 1 from result_revisions rr where rr.match_id=m.id and rr.state='verified') as "hasResult" from matches m join stages st on st.id=m.stage_id join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where t.id=${id} and (${matchId ?? null}::uuid is null or m.id=${matchId ?? null}::uuid) and ${publicEventVisible} and exists(select 1 from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id where ds.match_id=m.id and dr.published_at is not null and dr.superseded_at is null) order by st.ordinal,m.ordinal,m.id`,
      )
    ).rows;
    const slots = (
      await this.database.db.execute<PublicSlot>(
        sql`select ds.match_id as "matchId",ds.position,tm.id as "teamId",tm.name,ds.source_match_id as "sourceMatchId",source.ordinal as "sourceOrdinal",ds.source_placement as "sourcePlacement",ds.bye from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id join matches m on m.id=ds.match_id left join match_participants mp on mp.match_id=m.id and mp.position=ds.position left join entries e on e.id=coalesce(mp.entry_id,ds.entry_id) left join teams tm on tm.id=e.team_id left join matches source on source.id=ds.source_match_id where m.tournament_id=${id} and (${matchId ?? null}::uuid is null or m.id=${matchId ?? null}::uuid) and dr.published_at is not null and dr.superseded_at is null order by ds.match_id,ds.position`,
      )
    ).rows;
    return { items, slots };
  }
  private async standings(id: string) {
    const validSources = sql`exists(select 1 from standing_sources src where src.snapshot_id=${s.standingSnapshots.id}) and not exists(select 1 from standing_sources src join result_revisions rr on rr.id=src.result_revision_id where src.snapshot_id=${s.standingSnapshots.id} and (rr.state<>'verified' or not exists(select 1 from rule_versions rv where rv.id=rr.rule_version_id and rv.published_at is not null) or not exists(select 1 from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id where ds.match_id=rr.match_id and dr.published_at is not null)))`;
    const [snapshot] = await this.database.db
      .select({
        id: s.standingSnapshots.id,
        revision: s.standingSnapshots.revision,
        final: s.standingSnapshots.final,
        publishedAt: s.standingSnapshots.publishedAt,
      })
      .from(s.standingSnapshots)
      .where(
        and(
          eq(s.standingSnapshots.tournamentId, id),
          isNotNull(s.standingSnapshots.publishedAt),
          isNull(s.standingSnapshots.supersededAt),
          validSources,
        ),
      )
      .limit(1);
    if (!snapshot) return null;
    const rows = (
      await this.database.db.execute<{
        teamId: string;
        name: string;
        position: number;
        played: number;
        wins: number | null;
        losses: number | null;
        points: string | null;
        progression: string;
      }>(
        sql`select tm.id as "teamId",tm.name,sr.position,sr.played,sr.wins,sr.losses,sr.points,sr.progression from standing_rows sr join entries e on e.id=sr.entry_id join teams tm on tm.id=e.team_id where sr.snapshot_id=${snapshot.id} order by sr.position,tm.name,tm.id`,
      )
    ).rows;
    const held =
      (
        await this.database.db.execute(
          sql`select 1 from standing_sources src join disputes d on d.result_revision_id=src.result_revision_id where src.snapshot_id=${snapshot.id} and d.state in ('open','under_review','escalated') limit 1`,
        )
      ).rows.length > 0;
    return {
      revision: snapshot.revision,
      final: snapshot.final,
      publishedAt: snapshot.publishedAt,
      underReview: held,
      rows,
    };
  }
  async match(id: string) {
    const [lookup] = (
      await this.database.db.execute<{ tournamentId: string }>(
        sql`select m.tournament_id as "tournamentId" from matches m join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where m.id=${id} and ${publicEventVisible} and exists(select 1 from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id where ds.match_id=m.id and dr.published_at is not null)`,
      )
    ).rows;
    if (!lookup) throw new NotFoundException('Match not found');
    const event = await this.event(lookup.tournamentId, id);
    const match = event.schedule.items.find((m) => m.id === id)!;
    const [verified] = await this.database.db
      .select({
        id: s.resultRevisions.id,
        revision: s.resultRevisions.revision,
        verifiedAt: s.resultRevisions.verifiedAt,
      })
      .from(s.resultRevisions)
      .where(
        and(
          eq(s.resultRevisions.matchId, id),
          eq(s.resultRevisions.state, 'verified'),
          sql`exists(select 1 from rule_versions rv where rv.id=${s.resultRevisions.ruleVersionId} and rv.published_at is not null)`,
        ),
      )
      .limit(1);
    const scores = verified
      ? (
          await this.database.db.execute<{
            teamId: string;
            name: string;
            placement: number | null;
            score: string | null;
            points: string | null;
            outcome: string;
            progression: string | null;
          }>(
            sql`select tm.id as "teamId",tm.name,rs.placement,rs.score,rs.points,rs.outcome,(select pe.state from progression_events pe where pe.source_result_id=rs.result_revision_id and pe.entry_id=e.id and pe.superseded_at is null order by pe.created_at desc,pe.id desc limit 1) as progression from result_scores rs join match_participants mp on mp.id=rs.participant_id join entries e on e.id=mp.entry_id join teams tm on tm.id=e.team_id where rs.result_revision_id=${verified.id} order by rs.placement nulls last,mp.position`,
          )
        ).rows
      : [];
    const held =
      (
        await this.database.db.execute(
          sql`select 1 from disputes where match_id=${id} and state in ('open','under_review','escalated') limit 1`,
        )
      ).rows.length > 0;
    return {
      event: event.event,
      match,
      slots: event.schedule.slots.filter((slot) => slot.matchId === id),
      rules: { format: event.rules.format, lineupSize: event.rules.lineupSize },
      result: verified
        ? {
            revision: verified.revision,
            verifiedAt: verified.verifiedAt,
            underReview: held || match.state === 'disputed',
            scores,
          }
        : null,
      standings: event.standings,
      stream: await this.broadcast.status(id),
      replay: null,
    };
  }
}
export type PublicEvent = {
  id: string;
  name: string;
  description: string;
  category: string;
  state: string;
  gameId: string;
  gameName: string;
  organiser: string;
  startsAt: string;
  endsAt: string | null;
  registrationOpensAt: string;
  registrationClosesAt: string;
  participantLockAt: string;
  capacity: number;
  seasonId: string | null;
  teamCount: number;
  live: boolean;
};
export type PublicMatch = {
  id: string;
  ordinal: number;
  state: string;
  version: number;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  stageId: string;
  stageName: string;
  stageOrdinal: number;
  format: string;
  live: boolean;
  hasResult: boolean;
};
export type PublicSlot = {
  matchId: string;
  position: number;
  teamId: string | null;
  name: string | null;
  sourceMatchId: string | null;
  sourceOrdinal: number | null;
  sourcePlacement: number | null;
  bye: boolean;
};
