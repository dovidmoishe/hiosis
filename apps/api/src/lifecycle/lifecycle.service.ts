import { publicEventVisible } from '../public/visibility';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, desc, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import {
  EligibilityService,
  type EligibilityTx as Tx,
} from '../eligibility/eligibility.service';
import { STAFF_LOCK } from '../admin/staff.service';
import type { Principal } from '../common/principal';
import { isolated } from '../infrastructure/work.service';
@Injectable()
export class LifecycleService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly eligibility: EligibilityService,
  ) {}
  private async audit(
    tx: Tx,
    teamId: string,
    action: string,
    reason: string,
    actorId?: string,
  ) {
    await tx.insert(s.auditEvents).values({
      actorId: actorId ?? null,
      actorKind: actorId ? 'user' : 'system',
      resourceType: 'team',
      resourceId: teamId,
      requestId: randomUUID(),
      action: `registry.${action}`,
      reason,
    });
  }
  private async notify(
    tx: Tx,
    team: typeof s.teams.$inferSelect,
    type: string,
    key: string,
  ) {
    await tx
      .insert(s.notifications)
      .values({
        userId: team.ownerId,
        teamId: team.id,
        gameId: team.gameId,
        type,
        essential: true,
        payload: { teamId: team.id },
        dedupeKey: `${type}:${key}`,
      })
      .onConflictDoNothing();
  }
  async configure(
    a: Principal,
    i: {
      gameId: string;
      inactiveDays: number;
      warningDays: number;
      reason: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.session(a, true, tx);
      await this.access.require(a.userId, 'admin:access', { type: 'platform' });
      await this.access.require(a.userId, 'titles:manage', {
        type: 'platform',
      });
      await this.eligibility.lockGame(tx, i.gameId);
      const [game] = await tx
        .select()
        .from(s.games)
        .where(eq(s.games.id, i.gameId));
      if (!game) throw new NotFoundException('Title not found');
      if (
        !Number.isInteger(i.inactiveDays) ||
        i.inactiveDays < 1 ||
        i.inactiveDays > 730 ||
        !Number.isInteger(i.warningDays) ||
        i.warningDays < 1 ||
        i.warningDays > 90 ||
        i.reason.trim().length < 8
      )
        throw new BadRequestException(
          'Provide valid inactivity and warning periods and a reason',
        );
      await tx
        .update(s.games)
        .set({
          policy: {
            ...game.policy,
            inactiveDays: i.inactiveDays,
            warningDays: i.warningDays,
          },
          version: game.version + 1,
        })
        .where(eq(s.games.id, game.id));
      await tx.insert(s.auditEvents).values({
        actorId: a.userId,
        actorKind: 'user',
        resourceType: 'game',
        resourceId: game.id,
        action: 'registry.policy',
        requestId: randomUUID(),
        reason: i.reason,
        after: { inactiveDays: i.inactiveDays, warningDays: i.warningDays },
      });
      return { inactiveDays: i.inactiveDays, warningDays: i.warningDays };
    });
  }
  async status(a: Principal, teamId: string) {
    await this.access.resource(a, 'team:manage', { type: 'team', id: teamId });
    const cases = await this.database.db
      .select()
      .from(s.inactivityCases)
      .where(eq(s.inactivityCases.teamId, teamId))
      .orderBy(desc(s.inactivityCases.warnedAt))
      .limit(20);
    return { cases };
  }
  async command(
    a: Principal,
    i: { teamId: string; action: 'respond' | 'reactivate'; reason: string },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.resource(
        a,
        'team:manage',
        { type: 'team', id: i.teamId },
        tx,
      );
      const [lookup] = await tx
        .select()
        .from(s.teams)
        .where(eq(s.teams.id, i.teamId));
      await this.eligibility.lockGame(tx, lookup.gameId);
      const [team] = await tx
        .select()
        .from(s.teams)
        .where(eq(s.teams.id, i.teamId))
        .for('update');
      if (i.reason.trim().length < 8 || i.reason.length > 500)
        throw new BadRequestException(
          'Explain the request in 8 to 500 characters',
        );
      const [game] = await tx
        .select()
        .from(s.games)
        .where(eq(s.games.id, team.gameId));
      if (!game.publishedAt || game.archivedAt)
        throw new ConflictException('Title is unavailable');
      if (i.action === 'reactivate') {
        if (team.state !== 'inactive')
          throw new ConflictException('Only an inactive team can reactivate');
        const [count] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(s.registryAllocations)
          .where(
            and(
              eq(s.registryAllocations.gameId, team.gameId),
              isNull(s.registryAllocations.releasedAt),
            ),
          );
        if (
          game.activeTeamCapacity !== null &&
          count.n >= game.activeTeamCapacity
        )
          throw new ConflictException('No active team slots are available');
        const [members] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(s.teamMembers)
          .where(
            and(
              eq(s.teamMembers.teamId, team.id),
              isNull(s.teamMembers.leftAt),
            ),
          );
        if (members.n < game.rosterMin || members.n > game.rosterMax)
          throw new ConflictException(
            'Bring the roster within the current title requirements first',
          );
        await tx
          .insert(s.registryAllocations)
          .values({ teamId: team.id, gameId: team.gameId });
      } else if (team.state !== 'at_risk')
        throw new ConflictException('There is no active inactivity warning');
      await tx
        .update(s.teams)
        .set({ state: 'active', version: team.version + 1 })
        .where(eq(s.teams.id, team.id));
      await tx
        .update(s.inactivityCases)
        .set({
          state: i.action === 'reactivate' ? 'reactivated' : 'restored',
          resolvedAt: new Date(),
          resolvedBy: a.userId,
          reason: i.reason,
        })
        .where(
          and(
            eq(s.inactivityCases.teamId, team.id),
            isNull(s.inactivityCases.resolvedAt),
          ),
        );
      const key = randomUUID();
      await tx.insert(s.teamActivity).values({
        teamId: team.id,
        type: i.action === 'respond' ? 'registration_response' : 'reactivated',
        sourceKey: key,
        occurredAt: new Date(),
        details: { reason: i.reason },
      });
      await this.audit(tx, team.id, i.action, i.reason, a.userId);
      await this.notify(tx, team, `team.${i.action}`, key);
      return { state: 'active' };
    });
  }
  async sweep() {
    const games = await this.database.db
      .select()
      .from(s.games)
      .where(
        and(
          isNull(s.games.archivedAt),
          sql`${s.games.publishedAt} is not null`,
        ),
      );
    for (const game of games)
      await isolated(`registry.sweep:${game.id}`, () => this.sweepGame(game));
  }
  private async sweepGame(game: typeof s.games.$inferSelect) {
    await this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.eligibility.lockGame(tx, game.id);
      const inactiveDays = Number(game.policy.inactiveDays ?? 60),
        warningDays = Number(game.policy.warningDays ?? 14);
      if (
        !Number.isInteger(inactiveDays) ||
        inactiveDays < 1 ||
        !Number.isInteger(warningDays) ||
        warningDays < 1
      )
        throw new Error('Invalid inactivity policy');
      const teams = await tx
        .select()
        .from(s.teams)
        .where(
          and(
            eq(s.teams.gameId, game.id),
            sql`${s.teams.state} in ('active','at_risk')`,
          ),
        )
        .for('update');
      for (const team of teams) {
        const [activity] = await tx
          .select({ at: s.teamActivity.occurredAt })
          .from(s.teamActivity)
          .where(eq(s.teamActivity.teamId, team.id))
          .orderBy(desc(s.teamActivity.occurredAt))
          .limit(1);
        const last = activity?.at ?? team.createdAt;
        const [open] = await tx
          .select()
          .from(s.inactivityCases)
          .where(
            and(
              eq(s.inactivityCases.teamId, team.id),
              isNull(s.inactivityCases.resolvedAt),
            ),
          );
        const protectedEntry =
          (
            await tx.execute(
              sql`select 1 from entries e join tournaments t on t.id=e.tournament_id where e.team_id=${team.id} and e.released_at is null and t.state not in ('completed','archived','cancelled') limit 1`,
            )
          ).rows.length > 0;
        if (protectedEntry || (open && last > open.warnedAt)) {
          if (open) {
            await tx
              .update(s.inactivityCases)
              .set({
                state: protectedEntry ? 'protected' : 'restored',
                resolvedAt: new Date(),
                reason: protectedEntry
                  ? 'Accepted or live competition protects this registry slot'
                  : 'Participation resumed before release',
              })
              .where(eq(s.inactivityCases.id, open.id));
            await tx
              .update(s.teams)
              .set({ state: 'active', version: team.version + 1 })
              .where(eq(s.teams.id, team.id));
          }
          continue;
        }
        if (Date.now() - +last < inactiveDays * 86400000) continue;
        if (!open) {
          const [warning] = await tx
            .insert(s.inactivityCases)
            .values({
              teamId: team.id,
              policySnapshot: {
                inactiveDays,
                warningDays,
                lastActivity: last.toISOString(),
              },
              responseDeadline: new Date(Date.now() + warningDays * 86400000),
              reason:
                'No recorded participation or roster response within the title inactivity threshold',
            })
            .returning();
          await tx
            .update(s.teams)
            .set({ state: 'at_risk', version: team.version + 1 })
            .where(eq(s.teams.id, team.id));
          await this.audit(tx, team.id, 'warned', warning.reason);
          await this.notify(tx, team, 'team.inactivity_warning', warning.id);
        } else if (open.responseDeadline <= new Date()) {
          const reason =
            'Inactivity warning expired without response or protected competition obligations';
          await tx
            .update(s.registryAllocations)
            .set({ releasedAt: new Date(), releaseReason: reason })
            .where(
              and(
                eq(s.registryAllocations.teamId, team.id),
                isNull(s.registryAllocations.releasedAt),
              ),
            );
          await tx
            .update(s.teams)
            .set({ state: 'inactive', version: team.version + 1 })
            .where(eq(s.teams.id, team.id));
          await tx
            .update(s.inactivityCases)
            .set({ state: 'released', resolvedAt: new Date(), reason })
            .where(eq(s.inactivityCases.id, open.id));
          await this.audit(tx, team.id, 'released', reason);
          await this.notify(tx, team, 'team.inactive', open.id);
        }
      }
    });
  }
  async history(teamId: string) {
    const [team] = await this.database.db
      .select({
        id: s.teams.id,
        name: s.teams.name,
        state: s.teams.state,
        gameId: s.teams.gameId,
      })
      .from(s.teams)
      .where(eq(s.teams.id, teamId));
    if (!team) throw new NotFoundException('Team not found');
    const seasons = (
      await this.database.db.execute(
        sql`select t.id as "tournamentId",t.name,t.category,t.season_id as "seasonId",ss.final,sr.position,sr.played,sr.wins,sr.losses,sr.points,sr.progression from entries e join standing_rows sr on sr.entry_id=e.id join standing_snapshots ss on ss.id=sr.snapshot_id join tournaments t on t.id=e.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where e.team_id=${teamId} and ${publicEventVisible} and ss.published_at is not null and ss.superseded_at is null and exists(select 1 from standing_sources src where src.snapshot_id=ss.id) and not exists(select 1 from standing_sources src join result_revisions rr on rr.id=src.result_revision_id where src.snapshot_id=ss.id and rr.state<>'verified') order by t.starts_at desc limit 100`,
      )
    ).rows;
    const rosters = (
      await this.database.db.execute(
        sql`select rs.id,rs.tournament_id as "tournamentId",rs.revision,case when u.anonymised_at is null and u.disabled_at is null then rp.user_id end as "userId",case when u.anonymised_at is null and u.disabled_at is null then rp.display_name_snapshot else 'Former player' end as name,rp.substitute from roster_snapshots rs join entries e on e.id=rs.entry_id join tournaments t on t.id=e.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id join roster_players rp on rp.roster_id=rs.id join users u on u.id=rp.user_id where e.team_id=${teamId} and rs.locked_at is not null and ${publicEventVisible} order by rs.created_at desc,rp.substitute limit 500`,
      )
    ).rows;
    const awards = (
      await this.database.db.execute(
        sql`select a.id,a.type,a.category,a.created_at as "createdAt",a.revoked_at as "revokedAt",i.name_snapshot as issuer,t.id as "tournamentId",t.name as tournament from achievements a join achievement_issuers i on i.id=a.issuer_id join tournaments t on t.id=a.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where a.team_id=${teamId} and ${publicEventVisible} order by a.created_at desc limit 100`,
      )
    ).rows;
    return { team, seasons, rosters, awards };
  }
}
