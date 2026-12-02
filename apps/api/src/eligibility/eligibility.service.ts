import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import { WorkService } from '../infrastructure/work.service';
import { STAFF_LOCK } from '../admin/staff.service';
import {
  auditEvents,
  applications,
  authSessions,
  eligibilityCases,
  eligibilityEvaluations,
  eligibilityPolicies,
  entries,
  games,
  notifications,
  rosterPlayers,
  rosterSnapshots,
  ruleVersions,
  teamMembers,
  teams,
  tournaments,
  type PolicyDocument,
} from '../../lib/db/schema';
import type { Principal } from '../common/principal';

export type EligibilityTx = Parameters<
  Parameters<DatabaseService['db']['transaction']>[0]
>[0];
export type Requirements = {
  schemaVersion: 1;
  mode: 'preparation' | 'championship';
  minAccountAgeDays: number;
  profileComplete: boolean;
  confirmedHandle: boolean;
  minVerifiedMatches: number;
  minActivityPoints: number;
  pointsPerMatch: number;
  minActiveMembers: number;
  activeWithinDays: number;
  categories: string[];
  qualifierMode: 'none' | 'participated' | 'qualified';
  qualifierIds: string[];
};
export const REQUIREMENTS: Requirements = {
  schemaVersion: 1,
  mode: 'preparation',
  minAccountAgeDays: 0,
  profileComplete: true,
  confirmedHandle: false,
  minVerifiedMatches: 0,
  minActivityPoints: 0,
  pointsPerMatch: 1,
  minActiveMembers: 0,
  activeWithinDays: 60,
  categories: ['official', 'community', 'publisher'],
  qualifierMode: 'none',
  qualifierIds: [],
};
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    v,
  );
export function validateRequirements(value: unknown): Requirements {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException('Requirements must be a supported policy');
  const raw = value as Record<string, unknown>;
  if (
    raw.schemaVersion !== 1 ||
    Object.keys(raw).some((k) => !Object.hasOwn(REQUIREMENTS, k))
  )
    throw new BadRequestException(
      'Unsupported eligibility requirement; only measured platform requirements are allowed',
    );
  const r = { ...REQUIREMENTS, ...raw } as Requirements;
  const ranges: [keyof Requirements, number, number][] = [
    ['minAccountAgeDays', 0, 3650],
    ['minVerifiedMatches', 0, 100000],
    ['minActivityPoints', 0, 10000000],
    ['pointsPerMatch', 1, 100],
    ['minActiveMembers', 0, 100],
    ['activeWithinDays', 1, 3650],
  ];
  if (
    ranges.some(
      ([k, min, max]) =>
        !Number.isInteger(r[k]) || Number(r[k]) < min || Number(r[k]) > max,
    ) ||
    typeof r.profileComplete !== 'boolean' ||
    typeof r.confirmedHandle !== 'boolean' ||
    !['preparation', 'championship'].includes(r.mode) ||
    !['none', 'participated', 'qualified'].includes(r.qualifierMode) ||
    !Array.isArray(r.categories) ||
    !r.categories.length ||
    r.categories.length > 3 ||
    r.categories.some(
      (c) => !['official', 'community', 'publisher'].includes(c),
    ) ||
    new Set(r.categories).size !== r.categories.length ||
    !Array.isArray(r.qualifierIds) ||
    r.qualifierIds.length > 20 ||
    r.qualifierIds.some((id) => !uuid(id)) ||
    new Set(r.qualifierIds).size !== r.qualifierIds.length ||
    (r.qualifierMode === 'none') !== (r.qualifierIds.length === 0)
  )
    throw new BadRequestException(
      'Check the published eligibility requirements',
    );
  if (
    r.mode === 'preparation' &&
    (r.minAccountAgeDays ||
      r.minVerifiedMatches ||
      r.minActivityPoints ||
      r.qualifierIds.length)
  )
    throw new BadRequestException(
      'Preparation events must admit newcomers without prior competitive activity',
    );
  return r;
}
type Check = {
  key: string;
  label: string;
  met: boolean;
  current: number | string;
  target: number | string;
  source: string;
};
type Fact = {
  id: string;
  name: string;
  ageDays: number;
  active: boolean;
  profileExists: boolean;
  profileComplete: boolean;
  confirmedHandle: boolean;
  profileVersion: number;
  verifiedMatches: number;
  recentMatches: number;
  suspended: boolean;
};
type Evaluation = {
  eligible: boolean;
  policyId: string;
  policyRevision: number;
  mode: string;
  gameId: string;
  teamId?: string;
  teamVersion?: number;
  userId?: string;
  checks: Check[];
  members: {
    userId: string;
    name: string;
    eligible: boolean;
    active: boolean;
    checks: Check[];
  }[];
  evaluatedAt: string;
  sources: Record<string, unknown>;
};
type Context = {
  gameId: string;
  teamId?: string;
  userId?: string;
  policyId?: string;
  tournamentId?: string;
  rosterUserIds?: string[];
};

@Injectable()
export class EligibilityService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly work: WorkService,
  ) {}
  async lockGame(tx: EligibilityTx, gameId: string) {
    const [game] = await tx
      .select()
      .from(games)
      .where(eq(games.id, gameId))
      .for('update');
    if (!game) throw new NotFoundException('Title not found');
    return game;
  }
  private async platform(actor: Principal, tx?: EligibilityTx) {
    await this.access.session(actor, true, tx);
    const db = tx ?? this.database.db;
    const g = await db.execute(
      sql`select 1 where exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='admin:access' and p.revoked_at is null) and exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='eligibility:manage' and p.revoked_at is null)`,
    );
    if (!g.rows.length)
      throw new ForbiddenException(
        'Eligibility management permission is required',
      );
  }
  async policies(gameId: string) {
    const rows = await this.database.db
      .select({
        id: eligibilityPolicies.id,
        revision: eligibilityPolicies.revision,
        requirements: eligibilityPolicies.requirements,
        publishedAt: eligibilityPolicies.publishedAt,
      })
      .from(eligibilityPolicies)
      .innerJoin(games, eq(games.id, eligibilityPolicies.gameId))
      .where(
        and(
          eq(eligibilityPolicies.gameId, gameId),
          isNull(eligibilityPolicies.tournamentId),
          sql`${eligibilityPolicies.publishedAt} is not null`,
          sql`${games.publishedAt} is not null`,
          isNull(games.archivedAt),
        ),
      )
      .orderBy(desc(eligibilityPolicies.revision))
      .limit(100);
    return { items: rows };
  }
  async qualifierOptions(gameId: string) {
    return {
      items: await this.database.db
        .select({
          id: tournaments.id,
          name: tournaments.name,
          category: tournaments.category,
        })
        .from(tournaments)
        .where(
          and(
            eq(tournaments.gameId, gameId),
            sql`${tournaments.publishedAt} is not null`,
            sql`${tournaments.state} not in ('draft','cancelled')`,
          ),
        )
        .orderBy(tournaments.name, tournaments.id)
        .limit(100),
    };
  }
  async workspace(actor: Principal) {
    await this.access.session(actor);
    let gameManagement = false;
    try {
      await this.platform(actor);
      gameManagement = true;
    } catch {
      /* Scoped organisers have no global policy power. */
    }
    const all = await this.database.db
      .select({
        id: tournaments.id,
        name: tournaments.name,
        gameId: tournaments.gameId,
      })
      .from(tournaments)
      .where(
        sql`${tournaments.ownerId}=${actor.userId} or exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.tournament_id=${tournaments.id} and p.capability='tournament:manage' and p.revoked_at is null) or (exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='staff:manage' and p.revoked_at is null) and exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='admin:access' and p.revoked_at is null))`,
      )
      .limit(100);
    const events: typeof all = [];
    for (const event of all)
      try {
        await this.access.resource(actor, 'tournament:manage', {
          type: 'tournament',
          id: event.id,
        });
        events.push(event);
      } catch {
        /* Omit denied resources. */
      }
    const [session] = await this.database.db
      .select({ until: authSessions.staffVerifiedUntil })
      .from(authSessions)
      .where(eq(authSessions.id, actor.sessionId!));
    return {
      gameManagement,
      tournaments: events,
      verifiedUntil: session.until,
    };
  }
  async policyHistory(actor: Principal, gameId: string, tournamentId?: string) {
    if (tournamentId)
      await this.access.resource(actor, 'tournament:manage', {
        type: 'tournament',
        id: tournamentId,
      });
    else await this.platform(actor);
    return {
      items: await this.database.db
        .select()
        .from(eligibilityPolicies)
        .where(
          and(
            eq(eligibilityPolicies.gameId, gameId),
            tournamentId
              ? eq(eligibilityPolicies.tournamentId, tournamentId)
              : isNull(eligibilityPolicies.tournamentId),
          ),
        )
        .orderBy(desc(eligibilityPolicies.revision))
        .limit(100),
    };
  }
  async publish(
    actor: Principal,
    input: {
      gameId: string;
      tournamentId?: string;
      expectedRevision: number;
      requirements: unknown;
      reason: string;
    },
  ) {
    const r = validateRequirements(input.requirements);
    const reason = input.reason.trim();
    if (reason.length < 8 || reason.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      if (input.tournamentId)
        await this.access.resource(
          actor,
          'tournament:manage',
          { type: 'tournament', id: input.tournamentId },
          tx,
        );
      else await this.platform(actor, tx);
      const game = await this.lockGame(tx, input.gameId);
      if (
        !game.publishedAt ||
        game.archivedAt ||
        r.minActiveMembers > game.rosterMax
      )
        throw new ConflictException(
          'Policy requires an active published title and feasible roster',
        );
      if (input.tournamentId) {
        const [event] = await tx
          .select()
          .from(tournaments)
          .where(eq(tournaments.id, input.tournamentId));
        if (event.gameId !== input.gameId)
          throw new ForbiddenException(
            'Policy title does not match tournament',
          );
      }
      for (const id of r.qualifierIds) {
        const [qualifier] = await tx
          .select()
          .from(tournaments)
          .where(eq(tournaments.id, id));
        if (
          !qualifier ||
          qualifier.gameId !== game.id ||
          !qualifier.publishedAt ||
          ['draft', 'cancelled'].includes(qualifier.state) ||
          qualifier.id === input.tournamentId ||
          !r.categories.includes(qualifier.category)
        )
          throw new BadRequestException(
            'Qualifiers must be other published events in this title and allowed categories',
          );
      }
      const scope = and(
        eq(eligibilityPolicies.gameId, input.gameId),
        input.tournamentId
          ? eq(eligibilityPolicies.tournamentId, input.tournamentId)
          : isNull(eligibilityPolicies.tournamentId),
      );
      const [old] = await tx
        .select()
        .from(eligibilityPolicies)
        .where(scope)
        .orderBy(desc(eligibilityPolicies.revision))
        .limit(1);
      if ((old?.revision ?? 0) !== input.expectedRevision)
        throw new ConflictException(
          'Requirements changed; reload before publishing',
        );
      const [policy] = await tx
        .insert(eligibilityPolicies)
        .values({
          gameId: game.id,
          tournamentId: input.tournamentId,
          revision: (old?.revision ?? 0) + 1,
          requirements: r,
          createdBy: actor.userId,
          publishedAt: new Date(),
        })
        .returning();
      await this.audit(
        tx,
        actor.userId,
        'eligibility.policy_published',
        policy.id,
        reason,
        {
          revision: policy.revision,
          gameId: game.id,
          tournamentId: input.tournamentId ?? null,
        },
      );
      return policy;
    });
  }
  private audit(
    tx: EligibilityTx,
    actorId: string | null,
    action: string,
    id: string,
    reason: string,
    data: PolicyDocument,
  ) {
    return tx.insert(auditEvents).values({
      actorId,
      actorKind: actorId ? 'user' : 'system',
      action,
      resourceType: 'eligibility',
      resourceId: id,
      requestId: randomUUID(),
      reason,
      after: data,
    });
  }
  private async policy(tx: EligibilityTx, input: Context) {
    const [p] = await tx
      .select()
      .from(eligibilityPolicies)
      .where(
        and(
          eq(eligibilityPolicies.gameId, input.gameId),
          sql`${eligibilityPolicies.publishedAt} is not null`,
          input.policyId
            ? eq(eligibilityPolicies.id, input.policyId)
            : input.tournamentId
              ? eq(eligibilityPolicies.tournamentId, input.tournamentId)
              : isNull(eligibilityPolicies.tournamentId),
        ),
      )
      .orderBy(desc(eligibilityPolicies.revision))
      .limit(1);
    if (!p || (p.tournamentId && p.tournamentId !== input.tournamentId))
      throw new ConflictException('No applicable published eligibility policy');
    return { policy: p, requirements: validateRequirements(p.requirements) };
  }
  private async facts(
    tx: EligibilityTx,
    userId: string,
    gameId: string,
    r: Requirements,
    tournamentId?: string,
  ): Promise<Fact> {
    const categories = sql.join(
      r.categories.map((c) => sql`${c}::tournament_category`),
      sql`, `,
    );
    const data = await tx.execute<{
      id: string;
      name: string;
      ageDays: number;
      active: boolean;
      profileExists: boolean;
      profileComplete: boolean;
      confirmedHandle: boolean;
      profileVersion: number;
      verifiedMatches: number;
      recentMatches: number;
      suspended: boolean;
    }>(
      sql`select u.id,u.display_name as name,floor(extract(epoch from (clock_timestamp()-u.created_at))/86400)::int as "ageDays",(u.disabled_at is null and u.anonymised_at is null and u.email_verified_at is not null) as active,(p.id is not null) as "profileExists",(u.profile_completed_at is not null) as "profileComplete",(p.handle is not null and p.confirmed_at is not null) as "confirmedHandle",coalesce(p.version,0) as "profileVersion",(select count(distinct rr.match_id)::int from result_revisions rr join matches m on m.id=rr.match_id join tournaments t on t.id=rr.tournament_id join result_scores s on s.result_revision_id=rr.id join match_participants mp on mp.id=s.participant_id where t.game_id=${gameId} and t.category in (${categories}) and rr.state='verified' and m.state<>'cancelled' and m.started_at is not null and s.outcome in ('win','loss','draw','placed') and exists(select 1 from match_lineups l join roster_players rp on rp.id=l.roster_player_id where l.participant_id=mp.id and rp.user_id=u.id)) as "verifiedMatches",(select count(distinct rr.match_id)::int from result_revisions rr join matches m on m.id=rr.match_id join tournaments t on t.id=rr.tournament_id join result_scores s on s.result_revision_id=rr.id join match_participants mp on mp.id=s.participant_id where t.game_id=${gameId} and t.category in (${categories}) and rr.state='verified' and rr.verified_at>=clock_timestamp()-make_interval(days=>${r.activeWithinDays}) and m.state<>'cancelled' and m.started_at is not null and s.outcome in ('win','loss','draw','placed') and exists(select 1 from match_lineups l join roster_players rp on rp.id=l.roster_player_id where l.participant_id=mp.id and rp.user_id=u.id)) as "recentMatches",exists(select 1 from suspensions s where s.user_id=u.id and s.revoked_at is null and s.starts_at<=clock_timestamp() and (s.ends_at is null or s.ends_at>clock_timestamp()) and (s.game_id=${gameId} or (s.game_id is null and s.tournament_id is null) or s.tournament_id=${tournamentId ?? null}::uuid)) as suspended from users u left join player_game_profiles p on p.user_id=u.id and p.game_id=${gameId} where u.id=${userId}`,
    );
    if (!data.rows[0])
      throw new ConflictException('Roster member is unavailable');
    return data.rows[0];
  }
  private checks(f: Fact, r: Requirements): Check[] {
    const check = (
      key: string,
      label: string,
      current: number,
      target: number,
      source: string,
    ): Check => ({
      key,
      label,
      current,
      target,
      met: current >= target,
      source,
    });
    return [
      check(
        'account_active',
        'Verified, active account',
        Number(f.active),
        1,
        'application identity',
      ),
      check(
        'title_profile',
        'Title selected',
        Number(f.profileExists),
        1,
        'player title profile',
      ),
      check(
        'profile_complete',
        'Complete account profile',
        Number(f.profileComplete),
        Number(r.profileComplete),
        'account profile',
      ),
      check(
        'confirmed_handle',
        'Staff-confirmed handle',
        Number(f.confirmedHandle),
        Number(r.confirmedHandle),
        `title profile v${f.profileVersion}`,
      ),
      check(
        'account_age',
        'Account age in days',
        f.ageDays,
        r.minAccountAgeDays,
        'account creation',
      ),
      check(
        'verified_matches',
        'Verified played matches',
        f.verifiedMatches,
        r.minVerifiedMatches,
        `verified lineups / ${r.categories.join(', ')}`,
      ),
      check(
        'activity_points',
        `Participation points (${r.pointsPerMatch} per verified match)`,
        f.verifiedMatches * r.pointsPerMatch,
        r.minActivityPoints,
        'verified played matches; no roster-change credit',
      ),
      check(
        'suspension',
        'No applicable suspension',
        Number(!f.suspended),
        1,
        'current platform/title/event suspensions',
      ),
    ];
  }
  private async qualifiers(
    tx: EligibilityTx,
    r: Requirements,
    userId?: string,
    teamId?: string,
  ): Promise<Check[]> {
    const checks: Check[] = [];
    for (const id of r.qualifierIds) {
      const [qualifier] = await tx
        .select({ name: tournaments.name })
        .from(tournaments)
        .where(eq(tournaments.id, id));
      const result =
        r.qualifierMode === 'participated'
          ? await tx.execute(
              sql`select 1 from result_revisions rr join matches m on m.id=rr.match_id join result_scores sc on sc.result_revision_id=rr.id join match_participants mp on mp.id=sc.participant_id join entries e on e.id=mp.entry_id where rr.tournament_id=${id} and rr.state='verified' and m.state<>'cancelled' and m.started_at is not null and sc.outcome in ('win','loss','draw','placed') and (${teamId ?? null}::uuid is not null and e.team_id=${teamId ?? null}::uuid or ${userId ?? null}::uuid is not null and exists(select 1 from match_lineups l join roster_players rp on rp.id=l.roster_player_id where l.participant_id=mp.id and rp.user_id=${userId ?? null}::uuid)) limit 1`,
            )
          : await tx.execute(
              sql`select 1 from standing_snapshots ss join standing_rows sr on sr.snapshot_id=ss.id join entries e on e.id=sr.entry_id where ss.tournament_id=${id} and ss.published_at is not null and ss.superseded_at is null and sr.progression='qualified' and exists(select 1 from standing_sources z join result_revisions rr on rr.id=z.result_revision_id where z.snapshot_id=ss.id and rr.state='verified') and (${teamId ?? null}::uuid is not null and e.team_id=${teamId ?? null}::uuid or ${userId ?? null}::uuid is not null and exists(select 1 from roster_snapshots rs join roster_players rp on rp.roster_id=rs.id where rs.entry_id=e.id and rs.locked_at is not null and rp.user_id=${userId ?? null}::uuid)) limit 1`,
            );
      checks.push({
        key: `qualifier:${id}`,
        label: `${r.qualifierMode === 'qualified' ? 'Qualify in' : 'Play a verified match in'} ${qualifier?.name ?? 'qualifying event'}`,
        met: result.rows.length > 0,
        current: result.rows.length ? 1 : 0,
        target: 1,
        source:
          r.qualifierMode === 'qualified'
            ? 'published qualification standings with verified sources'
            : 'verified played results',
      });
    }
    return checks;
  }
  async compute(
    tx: EligibilityTx,
    input: Context,
    limits?: { rosterMin: number; rosterMax: number; lineupSize: number },
  ): Promise<Evaluation> {
    const { policy, requirements: r } = await this.policy(tx, input);
    const [game] = await tx
      .select()
      .from(games)
      .where(eq(games.id, input.gameId));
    if (!game) throw new NotFoundException('Title not found');
    const evaluatedAt = new Date().toISOString();
    if (!input.teamId) {
      const fact = await this.facts(
        tx,
        input.userId!,
        game.id,
        r,
        input.tournamentId,
      );
      const checks = [
        ...this.checks(fact, r),
        ...(await this.qualifiers(tx, r, fact.id)),
      ];
      checks.push({
        key: 'title_available',
        label: 'Published active title',
        met: !!game.publishedAt && !game.archivedAt,
        current: Number(!!game.publishedAt && !game.archivedAt),
        target: 1,
        source: 'title catalogue',
      });
      return {
        eligible: checks.every((c) => c.met),
        policyId: policy.id,
        policyRevision: policy.revision,
        mode: r.mode,
        gameId: game.id,
        userId: fact.id,
        checks,
        members: [],
        evaluatedAt,
        sources: {
          profileVersion: fact.profileVersion,
          categories: r.categories,
        },
      };
    }
    const [team] = await tx
      .select()
      .from(teams)
      .where(eq(teams.id, input.teamId));
    if (!team || team.gameId !== game.id)
      throw new ForbiddenException('Team and title do not match');
    const current = await tx
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, team.id), isNull(teamMembers.leftAt)));
    const ids = input.rosterUserIds ?? current.map((m) => m.userId);
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !current.some((m) => m.userId === id))
    )
      throw new ConflictException(
        'The selected roster must contain current team members',
      );
    const members: Evaluation['members'] = [];
    for (const id of ids) {
      const f = await this.facts(tx, id, game.id, r, input.tournamentId);
      const checks = this.checks(f, r);
      const eligible = checks.every((c) => c.met);
      members.push({
        userId: id,
        name: f.name,
        eligible,
        active: eligible && (r.mode === 'preparation' || f.recentMatches > 0),
        checks,
      });
    }
    const bounds = limits ?? game;
    const active = members.filter((m) => m.active).length;
    const minimumActive = Math.max(
      r.minActiveMembers || game.requiredActiveMembers,
      bounds.lineupSize,
    );
    const suspended = await tx.execute(
      sql`select 1 from suspensions s where s.team_id=${team.id} and s.revoked_at is null and s.starts_at<=clock_timestamp() and (s.ends_at is null or s.ends_at>clock_timestamp()) and (s.game_id=${game.id} or s.game_id is null and s.tournament_id is null or s.tournament_id=${input.tournamentId ?? null}::uuid) limit 1`,
    );
    const checks: Check[] = [
      {
        key: 'title_available',
        label: 'Published active title',
        met: !!game.publishedAt && !game.archivedAt,
        current: Number(!!game.publishedAt && !game.archivedAt),
        target: 1,
        source: 'title catalogue',
      },
      {
        key: 'team_active',
        label: 'Active team registry',
        met: ['active', 'at_risk'].includes(team.state),
        current: team.state,
        target: 'active or at_risk',
        source: 'team status',
      },
      {
        key: 'roster',
        label: 'Complete competition roster',
        met: ids.length >= bounds.rosterMin && ids.length <= bounds.rosterMax,
        current: ids.length,
        target: `${bounds.rosterMin}–${bounds.rosterMax}`,
        source: limits ? 'frozen competition rules' : 'title defaults',
      },
      {
        key: 'members',
        label: 'Eligible roster members',
        met: members.every((m) => m.eligible),
        current: members.filter((m) => m.eligible).length,
        target: members.length,
        source: 'individual requirements below',
      },
      {
        key: 'active_members',
        label:
          r.mode === 'preparation'
            ? 'Prepared active members'
            : `Members with a verified match in ${r.activeWithinDays} days`,
        met: active >= minimumActive,
        current: active,
        target: minimumActive,
        source:
          r.mode === 'preparation'
            ? 'eligible current members; newcomer preparation'
            : 'recent verified played matches',
      },
      {
        key: 'team_suspension',
        label: 'No applicable team suspension',
        met: !suspended.rows.length,
        current: Number(!suspended.rows.length),
        target: 1,
        source: 'current platform/title/event suspensions',
      },
      ...(await this.qualifiers(tx, r, undefined, team.id)),
    ];
    return {
      eligible: checks.every((c) => c.met),
      policyId: policy.id,
      policyRevision: policy.revision,
      mode: r.mode,
      gameId: game.id,
      teamId: team.id,
      teamVersion: team.version,
      checks,
      members,
      evaluatedAt,
      sources: {
        memberships: current
          .filter((m) => ids.includes(m.userId))
          .map((m) => ({ id: m.id, userId: m.userId })),
        categories: r.categories,
      },
    };
  }
  private async persist(
    tx: EligibilityTx,
    evaluation: Evaluation,
    checkpoint: string,
  ) {
    const [saved] = await tx
      .insert(eligibilityEvaluations)
      .values({
        policyId: evaluation.policyId,
        teamId: evaluation.teamId,
        userId: evaluation.userId,
        checkpoint,
        eligible: evaluation.eligible,
        progress: evaluation,
        expiresAt: new Date(Date.now() + 300000),
      })
      .returning();
    return saved;
  }
  private async ownTeam(
    actor: Principal,
    id: string,
    tx: EligibilityTx,
    gameId?: string,
  ) {
    const [team] = await tx.select().from(teams).where(eq(teams.id, id));
    if (!team || (gameId && team.gameId !== gameId))
      throw new ForbiddenException('Team access denied');
    const [member] = await tx
      .select()
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, id),
          eq(teamMembers.userId, actor.userId),
          isNull(teamMembers.leftAt),
        ),
      );
    let manager = team.ownerId === actor.userId;
    if (!manager)
      try {
        await this.access.resource(
          actor,
          'team:manage',
          { type: 'team', id },
          tx,
        );
        manager = true;
      } catch {
        /* Members may view aggregate readiness. */
      }
    if (!manager && !member) throw new ForbiddenException('Team access denied');
    return manager;
  }
  async preview(actor: Principal, input: Context, save = false) {
    return this.database.db.transaction(async (tx) => {
      await this.access.session(actor, false, tx);
      await this.lockGame(tx, input.gameId);
      const manager = input.teamId
        ? await this.ownTeam(actor, input.teamId, tx, input.gameId)
        : true;
      if (input.tournamentId) {
        const [event] = await tx
          .select()
          .from(tournaments)
          .where(eq(tournaments.id, input.tournamentId));
        if (!event || event.gameId !== input.gameId)
          throw new ForbiddenException('Tournament access denied');
        if (!event.publishedAt || event.state === 'draft')
          await this.access.resource(
            actor,
            'tournament:manage',
            { type: 'tournament', id: event.id },
            tx,
          );
      }
      const evaluation = await this.compute(tx, {
        ...input,
        userId: input.teamId ? undefined : actor.userId,
      });
      if (save && input.teamId && !manager)
        throw new ForbiddenException(
          'Only team managers can record a team preparation check',
        );
      const saved = save
        ? await this.persist(tx, evaluation, 'preparation')
        : null;
      const cases = input.teamId
        ? await tx.execute(
            sql`select c.id,c.checkpoint,c.reason,t.name as "tournamentName" from eligibility_cases c join entries e on e.id=c.entry_id join tournaments t on t.id=e.tournament_id where e.team_id=${input.teamId} and c.state='open' order by c.created_at desc`,
          )
        : { rows: [] };
      const [session] = await tx
        .select({ expiresAt: authSessions.expiresAt })
        .from(authSessions)
        .where(eq(authSessions.id, actor.sessionId!));
      return {
        sessionExpiresAt: session.expiresAt,
        evaluation: {
          ...evaluation,
          members: manager
            ? evaluation.members
            : evaluation.members.filter((m) => m.userId === actor.userId),
          sources: manager
            ? evaluation.sources
            : { categories: evaluation.sources.categories },
        },
        evaluationId: saved?.id ?? null,
        holds: cases.rows,
        allowed: evaluation.eligible && !cases.rows.length,
      };
    });
  }
  private async openCase(
    tx: EligibilityTx,
    entryId: string,
    checkpoint: string,
    reason: string,
    evaluationId?: string,
  ) {
    const [created] = await tx
      .insert(eligibilityCases)
      .values({ entryId, checkpoint, reason, evaluationId })
      .onConflictDoNothing()
      .returning();
    const [existing] = await tx
      .select()
      .from(eligibilityCases)
      .where(
        and(
          eq(eligibilityCases.entryId, entryId),
          eq(eligibilityCases.checkpoint, checkpoint),
          eq(eligibilityCases.state, 'open'),
        ),
      );
    if (evaluationId)
      await tx
        .update(eligibilityCases)
        .set({ evaluationId, reason, updatedAt: new Date() })
        .where(eq(eligibilityCases.id, existing.id));
    if (created) {
      await this.audit(
        tx,
        null,
        'eligibility.case_opened',
        existing.id,
        reason,
        { entryId, checkpoint, evaluationId: evaluationId ?? null },
      );
      await this.caseNotification(tx, entryId, existing.id, 'opened');
    }
    return existing.id;
  }
  private async caseNotification(
    tx: EligibilityTx,
    entryId: string,
    caseId: string,
    state: string,
  ) {
    const [entry] = await tx
      .select({
        teamId: entries.teamId,
        gameId: entries.gameId,
        tournamentId: entries.tournamentId,
        ownerId: teams.ownerId,
      })
      .from(entries)
      .innerJoin(teams, eq(teams.id, entries.teamId))
      .where(eq(entries.id, entryId));
    await tx
      .insert(notifications)
      .values({
        userId: entry.ownerId,
        teamId: entry.teamId,
        gameId: entry.gameId,
        tournamentId: entry.tournamentId,
        type: `eligibility.case_${state}`,
        payload: { caseId, entryId, state },
        essential: true,
        dedupeKey: `eligibility:${caseId}:${state}`,
      })
      .onConflictDoNothing();
  }
  async changed(tx: EligibilityTx, teamId: string, reason: string) {
    await tx
      .update(eligibilityEvaluations)
      .set({ expiresAt: new Date() })
      .where(eq(eligibilityEvaluations.teamId, teamId));
    const active = await tx
      .select({ id: entries.id })
      .from(entries)
      .innerJoin(tournaments, eq(tournaments.id, entries.tournamentId))
      .where(
        and(
          eq(entries.teamId, teamId),
          isNull(entries.releasedAt),
          sql`${tournaments.state} not in ('completed','archived','cancelled')`,
        ),
      );
    for (const e of active)
      await this.openCase(tx, e.id, 'roster_change', reason);
  }
  async userChanged(
    tx: EligibilityTx,
    userId: string,
    gameId: string,
    reason: string,
    hold = true,
  ) {
    await tx
      .update(eligibilityEvaluations)
      .set({ expiresAt: new Date() })
      .where(
        and(
          eq(eligibilityEvaluations.userId, userId),
          sql`exists(select 1 from eligibility_policies p where p.id=${eligibilityEvaluations.policyId} and p.game_id=${gameId})`,
        ),
      );
    const current = await tx
      .select({ teamId: teamMembers.teamId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.userId, userId),
          eq(teamMembers.gameId, gameId),
          isNull(teamMembers.leftAt),
        ),
      );
    for (const m of current) {
      await tx
        .update(eligibilityEvaluations)
        .set({ expiresAt: new Date() })
        .where(eq(eligibilityEvaluations.teamId, m.teamId));
      if (!hold) continue;
      const affected = await tx.execute<{ id: string }>(
        sql`select e.id from entries e join tournaments t on t.id=e.tournament_id where e.team_id=${m.teamId} and e.released_at is null and t.state not in ('completed','archived','cancelled') and exists(select 1 from roster_snapshots r join rule_versions v on v.id=r.rule_version_id join eligibility_policies p on p.id=v.eligibility_policy_id join roster_players rp on rp.roster_id=r.id where r.entry_id=e.id and r.revision=(select max(r2.revision) from roster_snapshots r2 where r2.entry_id=e.id) and rp.user_id=${userId} and p.requirements->>'confirmedHandle'='true')`,
      );
      for (const e of affected.rows)
        await this.openCase(tx, e.id, 'identity_change', reason);
    }
  }
  // Called inside a future admission/draw/start transaction. It never admits,
  // drops a team, locks a draw, or advances a match as a side effect.
  async checkpointInTransaction(
    tx: EligibilityTx,
    input: {
      teamId: string;
      tournamentId: string;
      ruleVersionId: string;
      checkpoint: string;
      rosterUserIds?: string[];
    },
    proposed = false,
  ) {
    const [event] = await tx
      .select()
      .from(tournaments)
      .where(eq(tournaments.id, input.tournamentId));
    if (!event) throw new NotFoundException('Tournament not found');
    await this.lockGame(tx, event.gameId);
    const [team] = await tx
      .select()
      .from(teams)
      .where(eq(teams.id, input.teamId))
      .for('update');
    const [rules] = await tx
      .select()
      .from(ruleVersions)
      .where(eq(ruleVersions.id, input.ruleVersionId));
    if (
      !team ||
      team.gameId !== event.gameId ||
      !rules ||
      rules.tournamentId !== event.id ||
      !rules.publishedAt
    )
      throw new ConflictException(
        'Select the published competition rule version',
      );
    const [entry] = await tx
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.teamId, team.id),
          eq(entries.tournamentId, event.id),
          isNull(entries.releasedAt),
        ),
      );
    const [currentRoster] = entry
      ? await tx
          .select()
          .from(rosterSnapshots)
          .where(eq(rosterSnapshots.entryId, entry.id))
          .orderBy(desc(rosterSnapshots.revision))
          .limit(1)
      : [];
    const [application] = await tx
      .select()
      .from(applications)
      .where(
        and(
          eq(applications.teamId, team.id),
          eq(applications.tournamentId, event.id),
        ),
      );
    const [latestRules] = await tx
      .select({ id: ruleVersions.id })
      .from(ruleVersions)
      .where(
        and(
          eq(ruleVersions.tournamentId, event.id),
          sql`${ruleVersions.publishedAt} is not null`,
        ),
      )
      .orderBy(desc(ruleVersions.revision))
      .limit(1);
    const authoritativeRuleId = entry
      ? currentRoster?.ruleVersionId
      : application
        ? application.ruleVersionId
        : latestRules?.id;
    if (rules.id !== authoritativeRuleId)
      throw new ConflictException(
        'Use the rules frozen for this entry or application; new applications use the latest published rules',
      );
    let rosterUserIds = input.rosterUserIds;
    if (!proposed && entry) {
      const [roster] = await tx
        .select()
        .from(rosterSnapshots)
        .where(eq(rosterSnapshots.entryId, entry.id))
        .orderBy(desc(rosterSnapshots.revision))
        .limit(1);
      if (
        !roster ||
        roster.ruleVersionId !== rules.id ||
        (input.checkpoint === 'competition_start' && !roster.lockedAt)
      )
        throw new ConflictException(
          'A current locked roster is required before competition starts',
        );
      const players = await tx
        .select()
        .from(rosterPlayers)
        .where(eq(rosterPlayers.rosterId, roster.id));
      rosterUserIds = players.map((p) => p.userId);
      const current = await tx
        .select()
        .from(teamMembers)
        .where(
          and(eq(teamMembers.teamId, team.id), isNull(teamMembers.leftAt)),
        );
      if (
        players.some(
          (p) =>
            !current.some(
              (m) => m.id === p.membershipId && m.userId === p.userId,
            ),
        )
      )
        throw new ConflictException(
          'The competition roster requires a reviewed replacement snapshot',
        );
    }
    if (
      ['roster_lock', 'competition_start'].includes(input.checkpoint) &&
      !entry
    )
      throw new ConflictException('An accepted entry is required');
    const evaluation = await this.compute(
      tx,
      {
        gameId: event.gameId,
        teamId: team.id,
        policyId: rules.eligibilityPolicyId,
        tournamentId: event.id,
        rosterUserIds,
      },
      rules,
    );
    const saved = await this.persist(tx, evaluation, input.checkpoint);
    if (!evaluation.eligible && entry)
      await this.openCase(
        tx,
        entry.id,
        input.checkpoint,
        'Requirements are no longer met; staff must resolve readiness before progression',
        saved.id,
      );
    const holds = entry
      ? await tx
          .select({ id: eligibilityCases.id })
          .from(eligibilityCases)
          .where(
            and(
              eq(eligibilityCases.entryId, entry.id),
              eq(eligibilityCases.state, 'open'),
            ),
          )
      : [];
    return {
      evaluation,
      evaluationId: saved.id,
      holds,
      allowed: evaluation.eligible && !holds.length,
    };
  }
  async checkpoint(
    actor: Principal,
    input: {
      teamId: string;
      tournamentId: string;
      ruleVersionId: string;
      checkpoint:
        'application' | 'approval' | 'roster_lock' | 'competition_start';
      rosterUserIds?: string[];
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.session(actor, false, tx);
      if (input.checkpoint === 'application') {
        const manager = await this.ownTeam(actor, input.teamId, tx);
        if (!manager)
          throw new ForbiddenException('Team manager access required');
        const [event] = await tx
          .select()
          .from(tournaments)
          .where(eq(tournaments.id, input.tournamentId));
        if (
          !event?.publishedAt ||
          ['draft', 'cancelled', 'archived'].includes(event.state)
        )
          throw new ConflictException(
            'Tournament is not available for applications',
          );
      } else
        await this.access.resource(
          actor,
          'tournament:manage',
          { type: 'tournament', id: input.tournamentId },
          tx,
        );
      return this.checkpointInTransaction(tx, input);
    });
  }
  async cases(actor: Principal, tournamentId: string) {
    await this.access.resource(actor, 'tournament:manage', {
      type: 'tournament',
      id: tournamentId,
    });
    return {
      items: (
        await this.database.db.execute(
          sql`select c.id,c.checkpoint,c.reason,c.state,c.created_at as "createdAt",e.team_id as "teamId",t.name as "teamName" from eligibility_cases c join entries e on e.id=c.entry_id join teams t on t.id=e.team_id where e.tournament_id=${tournamentId} and c.state='open' order by c.created_at,c.id limit 100`,
        )
      ).rows,
    };
  }
  async resolve(actor: Principal, id: string, reason: string) {
    if (reason.trim().length < 8 || reason.length > 500)
      throw new BadRequestException('Provide a resolution reason');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [c] = await tx
        .select()
        .from(eligibilityCases)
        .where(eq(eligibilityCases.id, id));
      if (!c) throw new ForbiddenException('Readiness case is unavailable');
      const [entry] = await tx
        .select()
        .from(entries)
        .where(eq(entries.id, c.entryId));
      await this.access.resource(
        actor,
        'tournament:manage',
        { type: 'tournament', id: entry.tournamentId },
        tx,
      );
      if (c.state === 'resolved') return { state: 'resolved' };
      const [latest] = await tx
        .select()
        .from(rosterSnapshots)
        .where(eq(rosterSnapshots.entryId, entry.id))
        .orderBy(desc(rosterSnapshots.revision))
        .limit(1);
      if (!latest) throw new ConflictException('Entry has no roster snapshot');
      const decision = entry.releasedAt
        ? null
        : await this.checkpointInTransaction(tx, {
            teamId: entry.teamId,
            tournamentId: entry.tournamentId,
            ruleVersionId: latest.ruleVersionId,
            checkpoint: 'dependency_recheck',
          });
      if (decision && !decision.evaluation.eligible)
        return { state: 'open', ...decision };
      await tx
        .update(eligibilityCases)
        .set({
          state: 'resolved',
          resolvedAt: new Date(),
          resolvedBy: actor.userId,
          resolutionReason: reason.trim(),
          updatedAt: new Date(),
        })
        .where(eq(eligibilityCases.id, id));
      await this.audit(
        tx,
        actor.userId,
        'eligibility.case_resolved',
        id,
        reason.trim(),
        {
          evaluationId: decision?.evaluationId ?? null,
          releasedEntry: !!entry.releasedAt,
        },
      );
      await this.caseNotification(tx, entry.id, id, 'resolved');
      return {
        state: 'resolved',
        evaluationId: decision?.evaluationId ?? null,
      };
    });
  }
  async recordFactsChange(
    tx: EligibilityTx,
    sourceKey: string,
    input: {
      gameId?: string;
      teamId?: string;
      userId?: string;
      matchId?: string;
      reason: string;
    },
  ) {
    await this.work.enqueue(
      tx,
      'eligibility.recheck',
      `eligibility:${sourceKey}`,
      { ...input, changeId: randomUUID() },
    );
  }
  async processFactsChange(payload: PolicyDocument) {
    const { changeId, gameId, teamId, userId, matchId } = payload;
    if (
      !uuid(changeId) ||
      (gameId !== undefined && !uuid(gameId)) ||
      (teamId !== undefined && !uuid(teamId)) ||
      (userId !== undefined && !uuid(userId)) ||
      (matchId !== undefined && !uuid(matchId)) ||
      (!userId && !matchId && !teamId && !gameId)
    )
      throw new Error('Invalid eligibility job');
    await this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${changeId}))`,
      );
      if (
        (
          await tx
            .select({ id: auditEvents.id })
            .from(auditEvents)
            .where(
              and(
                eq(auditEvents.resourceId, changeId),
                eq(auditEvents.action, 'eligibility.facts_rechecked'),
              ),
            )
        ).length
      )
        return;
      const affected = await tx.execute<{ id: string; gameId: string }>(
        sql`select distinct t.id,t.game_id as "gameId" from teams t where (${gameId ?? null}::uuid is null or t.game_id=${gameId ?? null}::uuid) and (t.id=${teamId ?? null}::uuid or (${gameId ?? null}::uuid is not null and ${teamId ?? null}::uuid is null and ${userId ?? null}::uuid is null and ${matchId ?? null}::uuid is null) or exists(select 1 from team_members m where m.team_id=t.id and m.left_at is null and (m.user_id=${userId ?? null}::uuid or exists(select 1 from match_lineups l join roster_players rp on rp.id=l.roster_player_id join match_participants mp on mp.id=l.participant_id where rp.user_id=m.user_id and mp.match_id=${matchId ?? null}::uuid))) or exists(select 1 from match_participants mp join entries e on e.id=mp.entry_id where e.team_id=t.id and mp.match_id=${matchId ?? null}::uuid)) order by t.game_id,t.id`,
      );
      for (const team of affected.rows) {
        await this.lockGame(tx, team.gameId);
        await tx
          .select()
          .from(teams)
          .where(eq(teams.id, team.id))
          .for('update');
        await tx
          .update(eligibilityEvaluations)
          .set({ expiresAt: new Date() })
          .where(eq(eligibilityEvaluations.teamId, team.id));
        const recipients = (
          await tx.execute<{ id: string }>(
            sql`select owner_id as id from teams where id=${team.id} union select user_id as id from team_members where team_id=${team.id} and left_at is null`,
          )
        ).rows;
        for (const person of recipients)
          await tx
            .insert(notifications)
            .values({
              userId: person.id,
              gameId: team.gameId,
              teamId: team.id,
              type: 'eligibility.updated',
              payload: { teamId: team.id },
              essential: false,
              dedupeKey: `eligibility:${changeId}:${team.id}`,
            })
            .onConflictDoNothing();
        const active = await tx
          .select({ id: entries.id, tournamentId: entries.tournamentId })
          .from(entries)
          .innerJoin(tournaments, eq(tournaments.id, entries.tournamentId))
          .where(
            and(
              eq(entries.teamId, team.id),
              isNull(entries.releasedAt),
              sql`${tournaments.state} not in ('completed','archived','cancelled')`,
            ),
          );
        for (const entry of active) {
          const [roster] = await tx
            .select()
            .from(rosterSnapshots)
            .where(eq(rosterSnapshots.entryId, entry.id))
            .orderBy(desc(rosterSnapshots.revision))
            .limit(1);
          if (!roster) {
            await this.openCase(
              tx,
              entry.id,
              'activity_recheck',
              'Staff must review missing roster evidence',
            );
            continue;
          }
          const [rule] = await tx
            .select()
            .from(ruleVersions)
            .where(eq(ruleVersions.id, roster.ruleVersionId));
          const [p] = await tx
            .select()
            .from(eligibilityPolicies)
            .where(eq(eligibilityPolicies.id, rule.eligibilityPolicyId));
          try {
            validateRequirements(p.requirements);
          } catch {
            await this.openCase(
              tx,
              entry.id,
              'activity_recheck',
              'Published requirements need staff review',
            );
            continue;
          }
          try {
            await this.checkpointInTransaction(tx, {
              teamId: team.id,
              tournamentId: entry.tournamentId,
              ruleVersionId: rule.id,
              checkpoint: 'dependency_recheck',
            });
          } catch (e) {
            if (
              e instanceof ConflictException ||
              e instanceof BadRequestException
            )
              await this.openCase(
                tx,
                entry.id,
                'activity_recheck',
                'Roster or published requirements need staff review',
              );
            else throw e;
          }
        }
      }
      if (userId)
        await tx
          .update(eligibilityEvaluations)
          .set({ expiresAt: new Date() })
          .where(eq(eligibilityEvaluations.userId, userId));
      await this.audit(
        tx,
        null,
        'eligibility.facts_rechecked',
        changeId,
        'Platform activity changed; readiness was rechecked without admitting or removing entries',
        { teams: affected.rows.length },
      );
    });
  }
}
