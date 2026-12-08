import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import {
  EligibilityService,
  type EligibilityTx as Tx,
} from '../eligibility/eligibility.service';
import { STAFF_LOCK } from '../admin/staff.service';
import {
  auditEvents,
  authSessions,
  entries,
  games,
  matchLineups,
  matchParticipants,
  matches,
  notifications,
  ownershipTransfers,
  permissionGrants,
  playerGameProfiles,
  registryAllocations,
  rosterPlayers,
  rosterSnapshots,
  ruleVersions,
  teamActivity,
  teamEvents,
  teamInvitations,
  teamJoinRequests,
  teamMembers,
  teamNameClaims,
  teams,
  users,
} from '../../lib/db/schema';
import type { Principal } from '../common/principal';

export type TeamCommand = {
  action: string;
  teamId: string;
  id?: string;
  userId?: string;
  email?: string;
  name?: string;
  version?: number;
  reason?: string;
};
@Injectable()
export class TeamsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly catalogue: CatalogueService,
    private readonly eligibility: EligibilityService,
  ) {}
  private reason(reason?: string) {
    if (!reason || reason.trim().length < 8 || reason.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return reason.trim();
  }
  private name(name: string) {
    const cleaned = name.trim().replace(/[ \t\r\n\f\v]+/g, ' ');
    if (
      cleaned.length < 2 ||
      cleaned.length > 80 ||
      /[\p{Cc}\p{Cf}]/u.test(cleaned)
    )
      throw new BadRequestException(
        'Team names need 2 to 80 visible characters',
      );
    return cleaned;
  }
  private normal(name: string) {
    return sql`lower(btrim(regexp_replace(${name}, '[[:space:]]+', ' ', 'g')))`;
  }
  private async activePlayer(tx: Tx, userId: string, gameId: string) {
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .for('share');
    const [profile] = await tx
      .select()
      .from(playerGameProfiles)
      .where(
        and(
          eq(playerGameProfiles.userId, userId),
          eq(playerGameProfiles.gameId, gameId),
        ),
      );
    const hold = await tx.execute(
      sql`select 1 from suspensions s where s.user_id=${userId} and s.revoked_at is null and s.starts_at<=clock_timestamp() and (s.ends_at is null or s.ends_at>clock_timestamp()) and (s.game_id=${gameId} or s.game_id is null and s.tournament_id is null) limit 1`,
    );
    if (
      !user ||
      user.disabledAt ||
      user.anonymisedAt ||
      !user.emailVerifiedAt ||
      !user.profileCompletedAt ||
      !profile ||
      hold.rows.length
    )
      throw new ConflictException(
        'Player needs an active verified account, completed profile, selected title and no applicable suspension',
      );
    return user;
  }
  private async event(
    tx: Tx,
    actor: Principal,
    team: typeof teams.$inferSelect,
    type: string,
    summary: string,
    details: Record<string, unknown> = {},
    recipients: string[] = [],
  ) {
    const key = randomUUID();
    await tx.insert(teamEvents).values({
      id: key,
      teamId: team.id,
      actorId: actor.userId,
      type,
      summary,
      details,
    });
    await tx.insert(teamActivity).values({
      teamId: team.id,
      type,
      sourceKey: `team:${key}`,
      occurredAt: new Date(),
      details: { eventId: key },
    });
    await tx.insert(auditEvents).values({
      actorId: actor.userId,
      actorKind: 'user',
      action: `team.${type}`,
      resourceType: 'team',
      resourceId: team.id,
      requestId: randomUUID(),
      reason: typeof details.reason === 'string' ? details.reason : summary,
      after: details,
    });
    for (const userId of [...new Set(recipients)])
      await tx
        .insert(notifications)
        .values({
          userId,
          teamId: team.id,
          gameId: team.gameId,
          type: `team.${type}`,
          payload: { teamId: team.id, eventId: key, summary },
          essential: true,
          dedupeKey: `team:${key}`,
        })
        .onConflictDoNothing();
  }
  private async unlocked(tx: Tx, teamId: string) {
    const locked = await tx.execute(
      sql`select 1 from entries e join tournaments t on t.id=e.tournament_id where e.team_id=${teamId} and e.released_at is null and t.state not in ('completed','archived','cancelled') and (t.participant_lock_at<=clock_timestamp() or t.state in ('participants_locked','scheduled','in_progress') or exists(select 1 from roster_snapshots r where r.entry_id=e.id and r.locked_at is not null) or exists(select 1 from draw_revisions d where d.tournament_id=t.id and d.published_at is not null and d.superseded_at is null)) limit 1`,
    );
    if (locked.rows.length)
      throw new ConflictException(
        'Competition roster is locked; staff must review any permitted substitution',
      );
  }
  private async join(
    tx: Tx,
    actor: Principal,
    team: typeof teams.$inferSelect,
    userId: string,
    max: number,
  ) {
    await this.unlocked(tx, team.id);
    const user = await this.activePlayer(tx, userId, team.gameId);
    if (!['active', 'at_risk', 'inactive'].includes(team.state))
      throw new ConflictException('Team is not accepting members');
    const existing = await tx
      .select()
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.userId, userId),
          eq(teamMembers.gameId, team.gameId),
          isNull(teamMembers.leftAt),
        ),
      );
    if (existing.length)
      throw new ConflictException(
        existing[0].teamId === team.id
          ? 'Player is already on this team'
          : 'Player already belongs to another team in this title',
      );
    const [size] = await tx
      .select({ total: count() })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, team.id), isNull(teamMembers.leftAt)));
    if (size.total >= max)
      throw new ConflictException(
        'The last roster slot has already been filled',
      );
    await tx
      .insert(teamMembers)
      .values({ teamId: team.id, gameId: team.gameId, userId });
    await tx
      .update(teams)
      .set({ version: team.version + 1 })
      .where(eq(teams.id, team.id));
    await this.eligibility.changed(
      tx,
      team.id,
      'Roster changed before lock; current readiness must be rechecked',
    );
    await this.event(
      tx,
      actor,
      team,
      'member_joined',
      `${user.displayName} joined the team`,
      { userId },
      [team.ownerId, userId],
    );
  }
  private async claimName(
    tx: Tx,
    gameId: string,
    teamId: string,
    name: string,
  ) {
    await tx
      .insert(teamNameClaims)
      .values({ gameId, teamId, normalisedName: this.normal(name) })
      .onConflictDoNothing();
    const [claim] = await tx
      .select()
      .from(teamNameClaims)
      .where(
        and(
          eq(teamNameClaims.gameId, gameId),
          sql`${teamNameClaims.normalisedName}=${this.normal(name)}`,
        ),
      );
    if (claim.teamId !== teamId)
      throw new ConflictException(
        'This team name is reserved by another team, including its history',
      );
  }
  async create(actor: Principal, gameId: string, name: string) {
    name = this.name(name);
    return this.database.db.transaction(async (tx) => {
      await this.access.session(actor, false, tx);
      const game = await this.eligibility.lockGame(tx, gameId);
      await this.catalogue.publishedTitle(gameId, tx);
      const user = await this.activePlayer(tx, actor.userId, game.id);
      const existing = await tx
        .select()
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.userId, user.id),
            eq(teamMembers.gameId, game.id),
            isNull(teamMembers.leftAt),
          ),
        );
      if (existing.length)
        throw new ConflictException(
          'Leave your current team in this title, or disband it if it is inactive, before creating another',
        );
      const [capacity] = await tx
        .select({ occupied: count() })
        .from(registryAllocations)
        .where(
          and(
            eq(registryAllocations.gameId, game.id),
            isNull(registryAllocations.releasedAt),
          ),
        );
      if (
        game.activeTeamCapacity != null &&
        capacity.occupied >= game.activeTeamCapacity
      )
        throw new ConflictException(
          'Active team capacity for this title has been reached',
        );
      const [team] = await tx
        .insert(teams)
        .values({
          gameId,
          ownerId: user.id,
          name,
          normalisedName: this.normal(name),
        })
        .onConflictDoNothing()
        .returning();
      if (!team)
        throw new ConflictException(
          'This team name is already used in this title',
        );
      await this.claimName(tx, game.id, team.id, name);
      await tx
        .insert(teamMembers)
        .values({ teamId: team.id, gameId, userId: user.id });
      await tx.insert(registryAllocations).values({ teamId: team.id, gameId });
      await this.event(
        tx,
        actor,
        team,
        'created',
        `${team.name} was created`,
        { ownerId: user.id },
        [user.id],
      );
      return { id: team.id, name: team.name };
    });
  }
  async discover(input: { gameId?: string; query?: string; offset: number }) {
    const where = and(
      input.gameId ? eq(teams.gameId, input.gameId) : undefined,
      sql`${teams.state} in ('active','at_risk')`,
      isNull(games.archivedAt),
      sql`${games.publishedAt} is not null`,
      sql`strpos(lower(${teams.name}),lower(${input.query ?? ''}))>0`,
    );
    const rows = await this.database.db
      .select({
        id: teams.id,
        name: teams.name,
        state: teams.state,
        gameId: games.id,
        gameName: games.name,
      })
      .from(teams)
      .innerJoin(games, eq(games.id, teams.gameId))
      .where(where)
      .orderBy(teams.name, teams.id)
      .limit(21)
      .offset(input.offset);
    return {
      items: rows.slice(0, 20),
      hasMore: rows.length > 20,
      offset: input.offset,
    };
  }
  async publicProfile(id: string, offset = 0) {
    const [team] = await this.database.db
      .select({
        id: teams.id,
        name: teams.name,
        state: teams.state,
        gameId: games.id,
        gameName: games.name,
        ownerId: teams.ownerId,
        rosterMin: games.rosterMin,
        rosterMax: games.rosterMax,
        lineupSize: games.lineupSize,
        requiredActiveMembers: games.requiredActiveMembers,
        createdAt: teams.createdAt,
      })
      .from(teams)
      .innerJoin(games, eq(games.id, teams.gameId))
      .where(eq(teams.id, id));
    if (!team) throw new NotFoundException('Team not found');
    const fields = {
      id: teamMembers.id,
      userId: users.id,
      name: sql<string>`case when ${users.anonymisedAt} is not null or ${users.disabledAt} is not null then 'Former player' else ${users.displayName} end`,
      joinedAt: teamMembers.joinedAt,
      leftAt: teamMembers.leftAt,
    };
    const roster = await this.database.db
      .select(fields)
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(and(eq(teamMembers.teamId, id), isNull(teamMembers.leftAt)))
      .orderBy(teamMembers.joinedAt, teamMembers.id)
      .limit(100);
    const membershipHistory = await this.database.db
      .select(fields)
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(
        and(eq(teamMembers.teamId, id), sql`${teamMembers.leftAt} is not null`),
      )
      .orderBy(desc(teamMembers.joinedAt), teamMembers.id)
      .limit(21)
      .offset(offset);
    const history = await this.database.db
      .select({
        id: teamEvents.id,
        type: teamEvents.type,
        summary: teamEvents.summary,
        createdAt: teamEvents.createdAt,
      })
      .from(teamEvents)
      .where(eq(teamEvents.teamId, id))
      .orderBy(desc(teamEvents.createdAt), teamEvents.id)
      .limit(21)
      .offset(offset);
    const placements = (
      await this.database.db.execute(
        sql`select sr.id,t.id as "tournamentId",t.name,t.category,sr.position,ss.published_at as "publishedAt" from standing_rows sr join standing_snapshots ss on ss.id=sr.snapshot_id join entries e on e.id=sr.entry_id join tournaments t on t.id=sr.tournament_id where e.team_id=${id} and t.published_at is not null and ss.published_at is not null and ss.superseded_at is null and ss.final order by ss.published_at desc,sr.id limit 21 offset ${offset}`,
      )
    ).rows;
    const awards = (
      await this.database.db.execute(
        sql`select a.id,a.type,a.category,t.name,i.name_snapshot as issuer from achievements a join tournaments t on t.id=a.tournament_id join achievement_issuers i on i.id=a.issuer_id join standing_snapshots ss on ss.id=a.basis_snapshot_id where a.team_id=${id} and a.revoked_at is null and i.revoked_at is null and ss.published_at is not null and ss.superseded_at is null and t.published_at is not null order by a.created_at desc,a.id limit 21 offset ${offset}`,
      )
    ).rows;
    return {
      team,
      roster,
      membershipHistory: membershipHistory.slice(0, 20),
      history: history.slice(0, 20),
      placements: placements.slice(0, 20),
      achievements: awards.slice(0, 20),
      hasMore:
        membershipHistory.length > 20 ||
        history.length > 20 ||
        placements.length > 20 ||
        awards.length > 20,
      offset,
    };
  }
  async workspace(actor: Principal) {
    await this.access.session(actor, false);
    const mine = (
      await this.database.db.execute(
        sql`select distinct t.id,t.name,t.state,t.game_id as "gameId",g.name as "gameName",t.owner_id=${actor.userId} as owner from teams t join games g on g.id=t.game_id where t.owner_id=${actor.userId} or exists(select 1 from team_members m where m.team_id=t.id and m.user_id=${actor.userId} and m.left_at is null) or exists(select 1 from permission_grants p where p.team_id=t.id and p.user_id=${actor.userId} and p.capability='team:manage' and p.revoked_at is null) order by t.name,t.id limit 100`,
      )
    ).rows;
    const invitations = (
      await this.database.db.execute(
        sql`select i.id,i.team_id as "teamId",t.name,g.name as "gameName",i.expires_at as "expiresAt",case when i.expires_at<=clock_timestamp() then 'expired' else i.state end as state from team_invitations i join teams t on t.id=i.team_id join games g on g.id=t.game_id where i.user_id=${actor.userId} and i.state='pending' order by i.created_at desc limit 100`,
      )
    ).rows;
    const transfers = (
      await this.database.db.execute(
        sql`select o.id,o.team_id as "teamId",t.name,o.expires_at as "expiresAt",case when o.expires_at<=clock_timestamp() then 'expired' else o.state end as state from ownership_transfers o join teams t on t.id=o.team_id where o.to_user_id=${actor.userId} and o.state='pending' order by o.created_at desc limit 100`,
      )
    ).rows;
    const requests = (
      await this.database.db.execute(
        sql`select r.id,r.team_id as "teamId",t.name,r.state from team_join_requests r join teams t on t.id=r.team_id where r.user_id=${actor.userId} and r.state='pending' order by r.created_at desc limit 100`,
      )
    ).rows;
    const [session] = await this.database.db
      .select({ expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .where(eq(authSessions.id, actor.sessionId!));
    return {
      teams: mine,
      invitations,
      transfers,
      requests,
      sessionExpiresAt: session.expiresAt,
    };
  }
  async detail(actor: Principal, id: string) {
    await this.access.session(actor, false);
    const publicData = await this.publicProfile(id);
    let canManage = false;
    try {
      await this.access.resource(actor, 'team:manage', { type: 'team', id });
      canManage = true;
    } catch {
      /* Public data remains public. */
    }
    const [team] = await this.database.db
      .select()
      .from(teams)
      .where(eq(teams.id, id));
    const pending = canManage
      ? (
          await this.database.db.execute(
            sql`select r.id,u.display_name as name,r.user_id as "userId",r.state from team_join_requests r join users u on u.id=r.user_id where r.team_id=${id} and r.state='pending' order by r.created_at limit 100`,
          )
        ).rows
      : [];
    const invitations = canManage
      ? (
          await this.database.db.execute(
            sql`select i.id,u.display_name as name,i.expires_at as "expiresAt",case when i.expires_at<=clock_timestamp() then 'expired' else i.state end as state from team_invitations i join users u on u.id=i.user_id where i.team_id=${id} and i.state='pending' order by i.created_at desc limit 100`,
          )
        ).rows
      : [];
    const transfers = canManage
      ? await this.database.db
          .select({
            id: ownershipTransfers.id,
            toUserId: ownershipTransfers.toUserId,
            state: ownershipTransfers.state,
            expiresAt: ownershipTransfers.expiresAt,
          })
          .from(ownershipTransfers)
          .where(
            and(
              eq(ownershipTransfers.teamId, id),
              eq(ownershipTransfers.state, 'pending'),
            ),
          )
      : [];
    return {
      ...publicData,
      version: team.version,
      canManage,
      delegatedManager: (
        await this.access.capabilities(actor.userId, { type: 'team', id })
      ).includes('team:manage'),
      owner: team.ownerId === actor.userId,
      member: publicData.roster.some(
        (m) => m.userId === actor.userId && !m.leftAt,
      ),
      requests: pending,
      invitations,
      transfers,
    };
  }
  async command(actor: Principal, c: TeamCommand) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.session(actor, false, tx);
      const [lookup] = await tx
        .select()
        .from(teams)
        .where(eq(teams.id, c.teamId));
      if (!lookup) throw new NotFoundException('Team not found');
      const game = await this.eligibility.lockGame(tx, lookup.gameId);
      const [team] = await tx
        .select()
        .from(teams)
        .where(eq(teams.id, lookup.id))
        .for('update');
      const managerActions = [
        'rename',
        'invite',
        'invite_cancel',
        'request_approve',
        'request_reject',
        'remove',
      ];
      if (managerActions.includes(c.action))
        await this.access.resource(
          actor,
          'team:manage',
          { type: 'team', id: team.id },
          tx,
        );
      if (c.action === 'rename') {
        const name = this.name(c.name ?? '');
        const reason = this.reason(c.reason);
        if (team.version !== c.version)
          throw new ConflictException('Team changed; reload before renaming');
        const existing = await tx
          .select({ id: teams.id })
          .from(teams)
          .where(
            and(
              eq(teams.gameId, game.id),
              sql`${teams.normalisedName}=${this.normal(name)}`,
            ),
          );
        if (existing.some((e) => e.id !== team.id))
          throw new ConflictException(
            'This name is already used in this title',
          );
        await this.claimName(tx, game.id, team.id, team.name);
        await this.claimName(tx, game.id, team.id, name);
        await tx
          .update(teams)
          .set({
            name,
            normalisedName: this.normal(name),
            version: team.version + 1,
          })
          .where(eq(teams.id, team.id));
        await this.event(
          tx,
          actor,
          team,
          'renamed',
          `${team.name} became ${name}`,
          { reason, previousName: team.name, name },
        );
        return { message: 'Team renamed.' };
      }
      if (c.action === 'invite' || c.action === 'request') {
        await this.catalogue.publishedTitle(game.id, tx);
        if (!['active', 'at_risk', 'inactive'].includes(team.state))
          throw new ConflictException('Team is not accepting members');
        const [target] =
          c.action === 'invite'
            ? await tx
                .select()
                .from(users)
                .where(
                  sql`lower(${users.email})=${(c.email ?? '').trim().toLowerCase()}`,
                )
            : await tx.select().from(users).where(eq(users.id, actor.userId));
        const generic = {
          message: "If that player can join, they'll receive an invitation.",
        };
        if (!target) {
          if (c.action === 'invite') return generic;
          throw new ConflictException('No eligible player found');
        }
        try {
          await this.activePlayer(tx, target.id, game.id);
        } catch (e) {
          if (c.action === 'invite') return generic;
          throw e;
        }
        if (
          (
            await tx
              .select()
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.userId, target.id),
                  eq(teamMembers.gameId, game.id),
                  isNull(teamMembers.leftAt),
                ),
              )
          ).length
        ) {
          if (c.action === 'invite') return generic;
          throw new ConflictException(
            'Player already belongs to a team in this title',
          );
        }
        if (c.action === 'invite') {
          await tx
            .update(teamInvitations)
            .set({ state: 'expired', respondedAt: new Date() })
            .where(
              and(
                eq(teamInvitations.teamId, team.id),
                eq(teamInvitations.userId, target.id),
                eq(teamInvitations.state, 'pending'),
                sql`${teamInvitations.expiresAt}<=clock_timestamp()`,
              ),
            );
          const hours = Number.isInteger(game.policy.inviteHours)
            ? Number(game.policy.inviteHours)
            : 168;
          const [invite] = await tx
            .insert(teamInvitations)
            .values({
              teamId: team.id,
              userId: target.id,
              invitedBy: actor.userId,
              expiresAt: sql`clock_timestamp()+make_interval(hours=>${hours})`,
            })
            .onConflictDoNothing()
            .returning();
          if (invite)
            await this.event(
              tx,
              actor,
              team,
              'invited',
              'A player was invited to the team',
              { userId: target.id },
              [target.id],
            );
          return generic;
        }
        const [pending] = await tx
          .insert(teamJoinRequests)
          .values({ teamId: team.id, userId: target.id })
          .onConflictDoNothing()
          .returning();
        if (pending)
          await this.event(
            tx,
            actor,
            team,
            'join_requested',
            'A player requested membership',
            { userId: target.id },
            [team.ownerId],
          );
        return { message: 'Join request pending.' };
      }
      if (
        ['invite_accept', 'invite_reject', 'invite_cancel'].includes(c.action)
      ) {
        const [invite] = await tx
          .select()
          .from(teamInvitations)
          .where(
            and(
              eq(teamInvitations.id, c.id!),
              eq(teamInvitations.teamId, team.id),
            ),
          )
          .for('update');
        if (
          !invite ||
          (c.action !== 'invite_cancel' && invite.userId !== actor.userId)
        )
          throw new ForbiddenException('Invitation access denied');
        if (invite.state !== 'pending')
          return { message: `Invitation ${invite.state}.` };
        const [clock] = (
          await tx.execute<{ now: Date }>(sql`select clock_timestamp() as now`)
        ).rows;
        const now = new Date(clock.now);
        const expired = invite.expiresAt <= now;
        if (!expired && c.action === 'invite_accept') {
          await this.catalogue.publishedTitle(game.id, tx);
          await this.join(tx, actor, team, invite.userId, game.rosterMax);
        }
        const state = expired
          ? 'expired'
          : c.action === 'invite_accept'
            ? 'accepted'
            : 'rejected';
        await tx
          .update(teamInvitations)
          .set({ state, respondedAt: now })
          .where(eq(teamInvitations.id, invite.id));
        await this.event(
          tx,
          actor,
          team,
          'invitation_resolved',
          `A team invitation was ${state}`,
          { invitationId: invite.id, action: c.action, state },
          [invite.userId, team.ownerId],
        );
        return { message: `Invitation ${state}.` };
      }
      if (
        ['request_approve', 'request_reject', 'request_withdraw'].includes(
          c.action,
        )
      ) {
        const [pending] = await tx
          .select()
          .from(teamJoinRequests)
          .where(
            and(
              eq(teamJoinRequests.id, c.id!),
              eq(teamJoinRequests.teamId, team.id),
            ),
          )
          .for('update');
        if (
          !pending ||
          (c.action === 'request_withdraw' && pending.userId !== actor.userId)
        )
          throw new ForbiddenException('Join request access denied');
        if (pending.state !== 'pending')
          return { message: `Request ${pending.state}.` };
        if (c.action === 'request_approve') {
          await this.catalogue.publishedTitle(game.id, tx);
          await this.join(tx, actor, team, pending.userId, game.rosterMax);
        }
        const state =
          c.action === 'request_approve'
            ? 'accepted'
            : c.action === 'request_reject'
              ? 'rejected'
              : 'withdrawn';
        const reason =
          c.action === 'request_reject'
            ? this.reason(c.reason)
            : 'Membership request resolved';
        await tx
          .update(teamJoinRequests)
          .set({
            state,
            reviewedBy: actor.userId,
            reviewedAt: new Date(),
            reason,
          })
          .where(eq(teamJoinRequests.id, pending.id));
        if (state !== 'accepted')
          await this.event(
            tx,
            actor,
            team,
            `request_${state}`,
            'A membership request was resolved',
            { userId: pending.userId, reason },
            [pending.userId],
          );
        return { message: `Request ${state}.` };
      }
      if (c.action === 'leave' || c.action === 'remove') {
        const userId = c.action === 'leave' ? actor.userId : c.userId!;
        const reason =
          c.action === 'remove'
            ? this.reason(c.reason)
            : 'Player left the team';
        if (userId === team.ownerId)
          throw new ConflictException(
            'The owner must complete an accepted ownership transfer before leaving',
          );
        await this.unlocked(tx, team.id);
        const [member] = await tx
          .update(teamMembers)
          .set({ leftAt: new Date(), leaveReason: reason })
          .where(
            and(
              eq(teamMembers.teamId, team.id),
              eq(teamMembers.userId, userId),
              isNull(teamMembers.leftAt),
            ),
          )
          .returning();
        if (!member)
          throw new ConflictException('Player is not a current team member');
        await tx
          .update(teams)
          .set({ version: team.version + 1 })
          .where(eq(teams.id, team.id));
        await tx
          .update(ownershipTransfers)
          .set({ state: 'cancelled', resolvedAt: new Date() })
          .where(
            and(
              eq(ownershipTransfers.teamId, team.id),
              eq(ownershipTransfers.toUserId, userId),
              eq(ownershipTransfers.state, 'pending'),
            ),
          );
        await this.eligibility.changed(
          tx,
          team.id,
          'A roster member left; readiness requires rechecking',
        );
        await this.event(
          tx,
          actor,
          team,
          c.action === 'leave' ? 'member_left' : 'member_removed',
          'A player left the team roster',
          { userId, reason },
          [team.ownerId, userId],
        );
        return { message: 'Membership ended. History preserved.' };
      }
      if (c.action === 'disband') {
        if (team.ownerId !== actor.userId)
          throw new ForbiddenException('Only the owner can disband the team');
        if (team.state !== 'inactive')
          throw new ConflictException('Only an inactive team can be disbanded');
        const reason = this.reason(c.reason);
        await this.unlocked(tx, team.id);
        const now = new Date();
        const ended = await tx
          .update(teamMembers)
          .set({ leftAt: now, leaveReason: reason })
          .where(
            and(eq(teamMembers.teamId, team.id), isNull(teamMembers.leftAt)),
          )
          .returning({ userId: teamMembers.userId });
        await tx
          .update(teamInvitations)
          .set({ state: 'revoked', respondedAt: now })
          .where(
            and(
              eq(teamInvitations.teamId, team.id),
              eq(teamInvitations.state, 'pending'),
            ),
          );
        await tx
          .update(teamJoinRequests)
          .set({
            state: 'rejected',
            reviewedBy: actor.userId,
            reviewedAt: now,
            reason: 'Team disbanded',
          })
          .where(
            and(
              eq(teamJoinRequests.teamId, team.id),
              eq(teamJoinRequests.state, 'pending'),
            ),
          );
        await tx
          .update(ownershipTransfers)
          .set({ state: 'cancelled', resolvedAt: now })
          .where(
            and(
              eq(ownershipTransfers.teamId, team.id),
              eq(ownershipTransfers.state, 'pending'),
            ),
          );
        await tx
          .update(registryAllocations)
          .set({ releasedAt: now, releaseReason: reason })
          .where(
            and(
              eq(registryAllocations.teamId, team.id),
              isNull(registryAllocations.releasedAt),
            ),
          );
        await tx
          .update(teams)
          .set({ state: 'archived', version: team.version + 1 })
          .where(eq(teams.id, team.id));
        await this.eligibility.changed(tx, team.id, 'Team disbanded');
        await this.event(
          tx,
          actor,
          team,
          'disbanded',
          `${team.name} was disbanded`,
          { reason, members: ended.map((m) => m.userId) },
          ended.map((m) => m.userId),
        );
        return { message: 'Team disbanded. History preserved.' };
      }
      if (c.action === 'transfer_propose' || c.action === 'transfer_cancel') {
        if (team.ownerId !== actor.userId)
          throw new ForbiddenException(
            'Only the current owner can transfer ownership',
          );
        if (c.action === 'transfer_cancel') {
          await tx
            .update(ownershipTransfers)
            .set({ state: 'cancelled', resolvedAt: new Date() })
            .where(
              and(
                eq(ownershipTransfers.id, c.id!),
                eq(ownershipTransfers.teamId, team.id),
                eq(ownershipTransfers.state, 'pending'),
              ),
            );
          await this.event(
            tx,
            actor,
            team,
            'ownership_cancelled',
            'The owner cancelled an ownership offer',
            { offerId: c.id },
          );
          return { message: 'Ownership offer cancelled.' };
        }
        if (
          !c.userId ||
          c.userId === actor.userId ||
          !(
            await tx
              .select()
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.teamId, team.id),
                  eq(teamMembers.userId, c.userId),
                  isNull(teamMembers.leftAt),
                ),
              )
          ).length
        )
          throw new ConflictException('Choose another current roster member');
        const reason = this.reason(c.reason);
        await tx
          .update(ownershipTransfers)
          .set({ state: 'expired', resolvedAt: new Date() })
          .where(
            and(
              eq(ownershipTransfers.teamId, team.id),
              eq(ownershipTransfers.state, 'pending'),
              sql`${ownershipTransfers.expiresAt}<=clock_timestamp()`,
            ),
          );
        const hours = Number.isInteger(game.policy.transferHours)
          ? Number(game.policy.transferHours)
          : 24;
        const [offer] = await tx
          .insert(ownershipTransfers)
          .values({
            teamId: team.id,
            fromUserId: actor.userId,
            toUserId: c.userId,
            expiresAt: sql`clock_timestamp()+make_interval(hours=>${hours})`,
          })
          .onConflictDoNothing()
          .returning();
        if (!offer)
          throw new ConflictException(
            'Cancel the current ownership offer before creating another',
          );
        await this.event(
          tx,
          actor,
          team,
          'ownership_offered',
          'An ownership transfer was offered',
          { reason, toUserId: c.userId },
          [c.userId],
        );
        return { message: 'Ownership offer sent.' };
      }
      if (c.action === 'transfer_accept' || c.action === 'transfer_reject') {
        const [offer] = await tx
          .select()
          .from(ownershipTransfers)
          .where(
            and(
              eq(ownershipTransfers.id, c.id!),
              eq(ownershipTransfers.teamId, team.id),
            ),
          )
          .for('update');
        if (!offer || offer.toUserId !== actor.userId)
          throw new ForbiddenException('Ownership offer access denied');
        if (offer.state !== 'pending')
          return { message: `Ownership offer ${offer.state}.` };
        const [clock] = (
          await tx.execute<{ now: Date }>(sql`select clock_timestamp() as now`)
        ).rows;
        let state =
          offer.expiresAt <= new Date(clock.now)
            ? 'expired'
            : c.action === 'transfer_reject'
              ? 'rejected'
              : 'accepted';
        if (
          offer.fromUserId !== team.ownerId ||
          !(
            await tx
              .select()
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.teamId, team.id),
                  eq(teamMembers.userId, actor.userId),
                  isNull(teamMembers.leftAt),
                ),
              )
          ).length
        )
          state = 'cancelled';
        if (state === 'accepted') {
          const fresh = await tx.execute(
            sql`select 1 from auth_sessions where id=${actor.sessionId} and (created_at>clock_timestamp()-interval '5 minutes' or staff_verified_until>clock_timestamp())`,
          );
          if (!fresh.rows.length)
            throw new ForbiddenException(
              'Sign in again before accepting ownership',
            );
          await this.activePlayer(tx, actor.userId, game.id);
          await tx
            .update(teams)
            .set({ ownerId: actor.userId, version: team.version + 1 })
            .where(eq(teams.id, team.id));
          await tx
            .update(permissionGrants)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(permissionGrants.teamId, team.id),
                eq(permissionGrants.userId, team.ownerId),
                isNull(permissionGrants.revokedAt),
              ),
            );
          await this.event(
            tx,
            actor,
            team,
            'ownership_transferred',
            'The new owner accepted team ownership',
            { previousOwnerId: team.ownerId, ownerId: actor.userId },
            [team.ownerId, actor.userId],
          );
        }
        await tx
          .update(ownershipTransfers)
          .set({ state, resolvedAt: new Date(clock.now) })
          .where(eq(ownershipTransfers.id, offer.id));
        if (state !== 'accepted')
          await this.event(
            tx,
            actor,
            team,
            'ownership_resolved',
            `An ownership offer was ${state}`,
            { offerId: offer.id, state },
            [team.ownerId],
          );
        return { message: `Ownership offer ${state}.` };
      }
      throw new BadRequestException('Unknown team action');
    });
  }
  async staffRosters(actor: Principal, tournamentId: string) {
    await this.access.resource(actor, 'tournament:manage', {
      type: 'tournament',
      id: tournamentId,
    });
    const accepted = await this.database.db
      .select({ id: entries.id, teamId: teams.id, teamName: teams.name })
      .from(entries)
      .innerJoin(teams, eq(teams.id, entries.teamId))
      .where(
        and(eq(entries.tournamentId, tournamentId), isNull(entries.releasedAt)),
      )
      .limit(100);
    const items = [] as {
      id: string;
      teamId: string;
      teamName: string;
      revision: number;
      registered: { userId: string; name: string }[];
      bench: { userId: string; name: string }[];
    }[];
    for (const e of accepted) {
      const [roster] = await this.database.db
        .select()
        .from(rosterSnapshots)
        .where(eq(rosterSnapshots.entryId, e.id))
        .orderBy(desc(rosterSnapshots.revision))
        .limit(1);
      if (!roster) continue;
      const registered = await this.database.db
        .select({
          userId: rosterPlayers.userId,
          name: rosterPlayers.displayNameSnapshot,
        })
        .from(rosterPlayers)
        .where(eq(rosterPlayers.rosterId, roster.id));
      const current = await this.database.db
        .select({ userId: users.id, name: users.displayName })
        .from(teamMembers)
        .innerJoin(users, eq(users.id, teamMembers.userId))
        .where(
          and(eq(teamMembers.teamId, e.teamId), isNull(teamMembers.leftAt)),
        );
      items.push({
        ...e,
        revision: roster.revision,
        registered,
        bench: current.filter(
          (m) => !registered.some((p) => p.userId === m.userId),
        ),
      });
    }
    return { items };
  }
  async substitute(
    actor: Principal,
    input: {
      entryId: string;
      outUserId: string;
      inUserId: string;
      revision: number;
      reason: string;
    },
  ) {
    const reason = this.reason(input.reason);
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [lookup] = await tx
        .select()
        .from(entries)
        .where(eq(entries.id, input.entryId));
      if (!lookup) throw new ForbiddenException('Entry access denied');
      await this.access.resource(
        actor,
        'tournament:manage',
        { type: 'tournament', id: lookup.tournamentId },
        tx,
      );
      await this.eligibility.lockGame(tx, lookup.gameId);
      const [team] = await tx
        .select()
        .from(teams)
        .where(eq(teams.id, lookup.teamId))
        .for('update');
      const terminal = await tx.execute(
        sql`select 1 from tournaments where id=${lookup.tournamentId} and state in ('completed','cancelled','archived')`,
      );
      if (terminal.rows.length)
        throw new ConflictException(
          'This competition is closed for roster changes',
        );
      const [entry] = await tx
        .select()
        .from(entries)
        .where(eq(entries.id, lookup.id))
        .for('update');
      if (entry.releasedAt)
        throw new ConflictException('Entry is no longer active');
      const [roster] = await tx
        .select()
        .from(rosterSnapshots)
        .where(eq(rosterSnapshots.entryId, entry.id))
        .orderBy(desc(rosterSnapshots.revision))
        .limit(1);
      if (!roster || roster.revision !== input.revision || !roster.lockedAt)
        throw new ConflictException(
          'Reload the current locked competition roster',
        );
      const [rule] = await tx
        .select()
        .from(ruleVersions)
        .where(eq(ruleVersions.id, roster.ruleVersionId));
      const [substitutions] = await tx
        .select({ total: count() })
        .from(teamEvents)
        .where(
          and(
            eq(teamEvents.teamId, team.id),
            eq(teamEvents.type, 'roster_substituted'),
            sql`${teamEvents.details}->>'entryId'=${entry.id}`,
          ),
        );
      if (
        rule.rules.allowEmergencySubstitutions !== true ||
        !Number.isInteger(rule.rules.maxEmergencySubstitutions) ||
        Number(rule.rules.maxEmergencySubstitutions) <= 0 ||
        substitutions.total >= Number(rule.rules.maxEmergencySubstitutions)
      )
        throw new ConflictException(
          'Published rules do not permit another emergency substitution',
        );
      const oldPlayers = await tx
        .select()
        .from(rosterPlayers)
        .where(eq(rosterPlayers.rosterId, roster.id));
      const outgoing = oldPlayers.find((p) => p.userId === input.outUserId);
      if (!outgoing || oldPlayers.some((p) => p.userId === input.inUserId))
        throw new ConflictException(
          'Choose a registered player and a different existing team bench member',
        );
      const [incoming] = await tx
        .select({
          membership: teamMembers,
          name: users.displayName,
          handle: playerGameProfiles.handle,
        })
        .from(teamMembers)
        .innerJoin(users, eq(users.id, teamMembers.userId))
        .innerJoin(
          playerGameProfiles,
          and(
            eq(playerGameProfiles.userId, users.id),
            eq(playerGameProfiles.gameId, team.gameId),
          ),
        )
        .where(
          and(
            eq(teamMembers.teamId, team.id),
            eq(teamMembers.userId, input.inUserId),
            isNull(teamMembers.leftAt),
          ),
        );
      if (!incoming)
        throw new ConflictException(
          'The replacement must already be a current member of this team',
        );
      const participants = await tx
        .select({ participant: matchParticipants, match: matches })
        .from(matchParticipants)
        .innerJoin(matches, eq(matches.id, matchParticipants.matchId))
        .where(eq(matchParticipants.entryId, entry.id))
        .orderBy(matches.id);
      if (
        participants.some(
          (p) =>
            ![
              'scheduled',
              'awaiting_attendance',
              'completed',
              'cancelled',
            ].includes(p.match.state),
        )
      )
        throw new ConflictException(
          'Resolve active matches before substituting the roster',
        );
      const decision = await this.eligibility.checkpointInTransaction(
        tx,
        {
          teamId: team.id,
          tournamentId: entry.tournamentId,
          ruleVersionId: rule.id,
          checkpoint: 'substitution',
          rosterUserIds: oldPlayers.map((p) =>
            p.userId === input.outUserId ? input.inUserId : p.userId,
          ),
        },
        true,
      );
      if (!decision.evaluation.eligible)
        return {
          message: 'Replacement does not meet the published requirements.',
          decision,
        };
      const [next] = await tx
        .insert(rosterSnapshots)
        .values({
          entryId: entry.id,
          teamId: team.id,
          tournamentId: entry.tournamentId,
          ruleVersionId: rule.id,
          revision: roster.revision + 1,
          createdBy: actor.userId,
          reason,
          lockedAt: new Date(),
        })
        .returning();
      const players = await tx
        .insert(rosterPlayers)
        .values(
          oldPlayers.map((p) => ({
            rosterId: next.id,
            teamId: team.id,
            userId: p.userId === input.outUserId ? input.inUserId : p.userId,
            membershipId:
              p.userId === input.outUserId
                ? incoming.membership.id
                : p.membershipId,
            displayNameSnapshot:
              p.userId === input.outUserId
                ? incoming.name
                : p.displayNameSnapshot,
            handleSnapshot:
              p.userId === input.outUserId ? incoming.handle : p.handleSnapshot,
            substitute: p.substitute,
          })),
        )
        .returning();
      for (const { participant, match } of participants.filter((p) =>
        ['scheduled', 'awaiting_attendance'].includes(p.match.state),
      )) {
        const [current] = await tx
          .select()
          .from(matches)
          .where(eq(matches.id, match.id))
          .for('update');
        const drafts = await tx.execute(
          sql`select 1 from result_revisions where match_id=${current.id} limit 1`,
        );
        if (
          current.startedAt ||
          !['scheduled', 'awaiting_attendance'].includes(current.state) ||
          drafts.rows.length
        )
          throw new ConflictException(
            'A future match started or already has result evidence; review it before substitution',
          );
        if (participant.rosterId !== roster.id)
          throw new ConflictException(
            'Future match uses another roster version; review it before substitution',
          );
        const lineups = await tx
          .select()
          .from(matchLineups)
          .where(eq(matchLineups.participantId, participant.id));
        const usersInLineup = lineups
          .map((l) => oldPlayers.find((p) => p.id === l.rosterPlayerId)!.userId)
          .map((id) => (id === input.outUserId ? input.inUserId : id));
        await tx
          .delete(matchLineups)
          .where(eq(matchLineups.participantId, participant.id));
        await tx
          .update(matchParticipants)
          .set({ rosterId: next.id })
          .where(eq(matchParticipants.id, participant.id));
        if (usersInLineup.length)
          await tx.insert(matchLineups).values(
            usersInLineup.map((id) => ({
              participantId: participant.id,
              rosterId: next.id,
              rosterPlayerId: players.find((p) => p.userId === id)!.id,
            })),
          );
      }
      await this.event(
        tx,
        actor,
        team,
        'roster_substituted',
        'Staff approved a competition roster replacement',
        {
          entryId: entry.id,
          previousRosterId: roster.id,
          rosterId: next.id,
          reason,
        },
        [team.ownerId],
      );
      return {
        message:
          'Reviewed roster snapshot published. Earlier lineups preserved.',
        rosterId: next.id,
        revision: next.revision,
      };
    });
  }
}
