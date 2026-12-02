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
import {
  authSessions,
  games,
  playerGameProfiles,
  playerProfileEvents,
  auditEvents,
  users,
  organisations,
  organisationGames,
  registryAllocations,
} from '../../lib/db/schema';
import { AccessService } from '../access/access.service';
import { EligibilityService } from '../eligibility/eligibility.service';
import { STAFF_LOCK } from '../admin/staff.service';
import type { Principal } from '../common/principal';

type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
type Db = Tx | DatabaseService['db'];
type Title = typeof games.$inferSelect;
export const FORMATS = ['single_elimination', 'placement_heats'] as const;
export type TitleInput = {
  id?: string;
  version?: number;
  name: string;
  slug: string;
  description: string;
  rosterMin: number;
  rosterMax: number;
  lineupSize: number;
  requiredActiveMembers: number;
  substitutes: number;
  activeTeamCapacity?: number | null;
  inviteHours?: number;
  transferHours?: number;
  formats: string[];
  publication: 'draft' | 'published';
  reason: string;
};

@Injectable()
export class CatalogueService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly eligibility: EligibilityService,
  ) {}
  private async platform(
    actor: Principal,
    capability: string,
    db: Db = this.database.db,
  ) {
    await this.access.session(actor, true, db);
    const result = await db.execute(
      sql`select 1 where exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='admin:access' and p.revoked_at is null) and exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability=${capability} and p.revoked_at is null)`,
    );
    if (!result.rows.length)
      throw new ForbiddenException('This staff permission is required');
  }
  private reason(reason: string) {
    if (reason.trim().length < 8 || reason.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return reason.trim();
  }
  private configuration(
    input: Pick<
      TitleInput,
      | 'rosterMin'
      | 'rosterMax'
      | 'lineupSize'
      | 'requiredActiveMembers'
      | 'formats'
      | 'substitutes'
    >,
  ) {
    if (
      input.lineupSize > input.rosterMin ||
      input.rosterMin > input.rosterMax ||
      input.requiredActiveMembers < input.lineupSize ||
      input.requiredActiveMembers > input.rosterMax ||
      input.rosterMax !== input.lineupSize + input.substitutes ||
      !input.formats.length ||
      input.formats.some((f) => !(FORMATS as readonly string[]).includes(f)) ||
      new Set(input.formats).size !== input.formats.length
    )
      throw new BadRequestException(
        'Check roster, substitutes, active members and supported formats',
      );
  }
  private projection(t: Title) {
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      version: t.version,
      rosterMin: t.rosterMin,
      rosterMax: t.rosterMax,
      lineupSize: t.lineupSize,
      requiredActiveMembers: t.requiredActiveMembers,
      activeTeamCapacity: t.activeTeamCapacity,
      inactiveDays: Number(t.policy.inactiveDays ?? 60),
      warningDays: Number(t.policy.warningDays ?? 14),
      inviteHours:
        typeof t.policy.inviteHours === 'number' ? t.policy.inviteHours : 168,
      transferHours:
        typeof t.policy.transferHours === 'number'
          ? t.policy.transferHours
          : 24,
      formats: Array.isArray(t.policy.formats)
        ? t.policy.formats.filter(
            (f) =>
              typeof f === 'string' &&
              (FORMATS as readonly string[]).includes(f),
          )
        : [],
      substitutes: t.rosterMax - t.lineupSize,
      description:
        typeof t.policy.description === 'string' ? t.policy.description : '',
      state: t.archivedAt ? 'archived' : t.publishedAt ? 'published' : 'draft',
    };
  }
  // Future tournament publication must use this validated catalogue boundary.
  async publishedTitle(id: string, db: Db = this.database.db) {
    const [title] = await db
      .select()
      .from(games)
      .where(eq(games.id, id))
      .for('share');
    if (!title || title.archivedAt || !title.publishedAt)
      throw new ConflictException('Title is not available for new activity');
    this.configuration({
      ...title,
      formats: title.policy.formats as string[],
      substitutes: title.policy.substitutes as number,
    });
    return title;
  }
  async list(offset: number, actor?: Principal) {
    if (actor) await this.platform(actor, 'titles:manage');
    const filter = actor
      ? undefined
      : and(isNull(games.archivedAt), sql`${games.publishedAt} is not null`);
    const items = await this.database.db
      .select()
      .from(games)
      .where(filter)
      .orderBy(games.name, games.id)
      .limit(20)
      .offset(offset);
    const [total] = await this.database.db
      .select({ count: count() })
      .from(games)
      .where(filter);
    return {
      items: items.map((t) => this.projection(t)),
      offset,
      total: total.count,
    };
  }
  private audit(
    tx: Tx,
    actor: Principal,
    action: string,
    resourceId: string,
    reason: string,
    before: unknown,
    after: unknown,
  ) {
    return tx.insert(auditEvents).values({
      actorId: actor.userId,
      actorKind: 'user',
      action,
      resourceType: 'catalogue',
      resourceId,
      reason,
      requestId: randomUUID(),
      before: before as Record<string, unknown> | null,
      after: after as Record<string, unknown>,
    });
  }
  async saveTitle(actor: Principal, input: TitleInput) {
    const reason = this.reason(input.reason);
    this.configuration(input);
    if (!input.name.trim() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug))
      throw new BadRequestException('Enter a title name and lowercase slug');
    await this.platform(actor, 'titles:manage');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.platform(actor, 'titles:manage', tx);
      const old = input.id
        ? (
            await tx
              .select()
              .from(games)
              .where(eq(games.id, input.id))
              .for('update')
          )[0]
        : undefined;
      if (input.id && !old) throw new NotFoundException('Title not found');
      if (old && old.version !== input.version)
        throw new ConflictException('Title changed; reload before saving');
      if (old && input.activeTeamCapacity != null) {
        const [active] = await tx
          .select({ total: count() })
          .from(registryAllocations)
          .where(
            and(
              eq(registryAllocations.gameId, old.id),
              isNull(registryAllocations.releasedAt),
            ),
          );
        if (active.total > input.activeTeamCapacity)
          throw new ConflictException(
            'Capacity is below occupied active team slots',
          );
      }
      const collision = await tx
        .select({ id: games.id })
        .from(games)
        .where(eq(games.slug, input.slug));
      if (collision.length && collision[0].id !== old?.id)
        throw new ConflictException('Title slug is already used');
      const values = {
        name: input.name.trim(),
        slug: input.slug,
        rosterMin: input.rosterMin,
        rosterMax: input.rosterMax,
        lineupSize: input.lineupSize,
        requiredActiveMembers: input.requiredActiveMembers,
        activeTeamCapacity: input.activeTeamCapacity ?? null,
        policy: {
          catalogueVersion: 1,
          inviteHours: input.inviteHours ?? 168,
          transferHours: input.transferHours ?? 24,
          formats: input.formats,
          substitutes: input.substitutes,
          description: input.description.trim(),
        },
        publishedAt: input.publication === 'published' ? new Date() : null,
        archivedAt: null,
        version: old ? old.version + 1 : 1,
      };
      const rows = old
        ? await tx
            .update(games)
            .set(values)
            .where(eq(games.id, old.id))
            .returning()
        : await tx
            .insert(games)
            .values(values)
            .onConflictDoNothing()
            .returning();
      if (!rows.length)
        throw new ConflictException('Title slug is already used');
      await this.audit(
        tx,
        actor,
        `title.${input.publication === 'published' ? 'published' : 'saved'}`,
        rows[0].id,
        reason,
        old ? this.projection(old) : null,
        this.projection(rows[0]),
      );
      return this.projection(rows[0]);
    });
  }
  async archive(actor: Principal, id: string, version: number, reason: string) {
    reason = this.reason(reason);
    await this.platform(actor, 'titles:manage');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.platform(actor, 'titles:manage', tx);
      const [old] = await tx
        .select()
        .from(games)
        .where(eq(games.id, id))
        .for('update');
      if (!old || old.version !== version)
        throw new ConflictException('Title changed; reload before archiving');
      const active = await tx.execute(
        sql`select 1 from tournaments where game_id=${id} and state not in ('draft','completed','cancelled','archived') limit 1`,
      );
      if (active.rows.length)
        throw new ConflictException(
          'Finish or cancel active tournaments before archiving this title',
        );
      const [next] = await tx
        .update(games)
        .set({ archivedAt: new Date(), version: old.version + 1 })
        .where(eq(games.id, id))
        .returning();
      await this.audit(
        tx,
        actor,
        'title.archived',
        id,
        reason,
        this.projection(old),
        this.projection(next),
      );
      return this.projection(next);
    });
  }
  async mine(actor: Principal) {
    await this.access.session(actor, false);
    const rows = await this.database.db
      .select({ profile: playerGameProfiles, title: games })
      .from(playerGameProfiles)
      .innerJoin(games, eq(games.id, playerGameProfiles.gameId))
      .where(eq(playerGameProfiles.userId, actor.userId))
      .orderBy(games.name);
    const [session] = await this.database.db
      .select({ expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .where(eq(authSessions.id, actor.sessionId!));
    return {
      sessionExpiresAt: session.expiresAt,
      items: rows.map((r) => ({
        ...r.profile,
        title: this.projection(r.title),
      })),
    };
  }
  async select(actor: Principal, gameId: string) {
    await this.access.session(actor, false);
    return this.database.db.transaction(async (tx) => {
      await this.access.session(actor, false, tx);
      await this.publishedTitle(gameId, tx);
      const [created] = await tx
        .insert(playerGameProfiles)
        .values({ userId: actor.userId, gameId })
        .onConflictDoNothing()
        .returning();
      if (created)
        await tx.insert(playerProfileEvents).values({
          profileId: created.id,
          profileVersion: created.version,
          actorId: actor.userId,
          action: 'selected',
          reason: 'Player selected this title',
        });
      return (
        created ??
        (
          await tx
            .select()
            .from(playerGameProfiles)
            .where(
              and(
                eq(playerGameProfiles.userId, actor.userId),
                eq(playerGameProfiles.gameId, gameId),
              ),
            )
        )[0]
      );
    });
  }
  async handle(
    actor: Principal,
    gameId: string,
    handle: string,
    version: number,
  ) {
    handle = handle.normalize('NFKC').trim();
    if (!handle || handle.length > 80 || /[\p{Cc}\p{Cf}]/u.test(handle))
      throw new BadRequestException(
        'Enter a handle of 1 to 80 visible characters',
      );
    return this.database.db.transaction(async (tx) => {
      await this.access.session(actor, false, tx);
      await this.publishedTitle(gameId, tx);
      const [old] = await tx
        .select()
        .from(playerGameProfiles)
        .where(
          and(
            eq(playerGameProfiles.userId, actor.userId),
            eq(playerGameProfiles.gameId, gameId),
          ),
        )
        .for('update');
      if (!old) throw new NotFoundException('Select this title first');
      if (old.version !== version)
        throw new ConflictException('Profile changed; reload before saving');
      const [event] = await tx
        .select()
        .from(playerProfileEvents)
        .where(eq(playerProfileEvents.profileId, old.id))
        .orderBy(desc(playerProfileEvents.profileVersion))
        .limit(1);
      if (old.handle === handle && event?.action !== 'rejected') return old;
      const [next] = await tx
        .update(playerGameProfiles)
        .set({
          handle,
          confirmedAt: null,
          confirmedBy: null,
          version: old.version + 1,
        })
        .where(eq(playerGameProfiles.id, old.id))
        .returning();
      await tx.insert(playerProfileEvents).values({
        profileId: next.id,
        profileVersion: next.version,
        actorId: actor.userId,
        action: 'handle_changed',
        handle,
        reason: 'Player submitted a handle for manual review',
      });
      await this.audit(
        tx,
        actor,
        'profile.handle_changed',
        next.id,
        'Player updated their title handle',
        { handle: old.handle, version: old.version },
        { handle, version: next.version },
      );
      await this.eligibility.userChanged(
        tx,
        actor.userId,
        gameId,
        'The submitted handle changed; confirmed-identity readiness must be rechecked',
      );
      return next;
    });
  }
  private async reviewAccess(
    actor: Principal,
    gameId: string,
    organisationId?: string,
    db: Db = this.database.db,
  ) {
    if (!organisationId) return this.platform(actor, 'profiles:confirm', db);
    await this.access.resource(
      actor,
      'profiles:confirm',
      { type: 'organisation', id: organisationId },
      db,
    );
    const [allowed] = await db
      .select()
      .from(organisationGames)
      .where(
        and(
          eq(organisationGames.organisationId, organisationId),
          eq(organisationGames.gameId, gameId),
          isNull(organisationGames.revokedAt),
        ),
      );
    if (!allowed)
      throw new ForbiddenException(
        'This title is not authorised for your organisation',
      );
  }
  async reviewScopes(actor: Principal) {
    await this.access.session(actor, false);
    let verified = true;
    try {
      await this.access.session(actor);
    } catch {
      verified = false;
    }
    const options: { id: string; name: string }[] = [];
    if (verified) {
      try {
        await this.platform(actor, 'profiles:confirm');
        options.push({ id: 'platform', name: 'Platform titles' });
      } catch {
        /* Exact grants are required. */
      }
      const orgs = await this.database.db
        .select()
        .from(organisations)
        .where(
          sql`${organisations.ownerId}=${actor.userId} or exists(select 1 from organisation_members m where m.organisation_id=${organisations.id} and m.user_id=${actor.userId} and m.left_at is null)`,
        );
      for (const org of orgs)
        try {
          await this.access.resource(actor, 'profiles:confirm', {
            type: 'organisation',
            id: org.id,
          });
          options.push({ id: org.id, name: org.name });
        } catch {
          /* Restricted organisations are omitted. */
        }
    }
    const [session] = await this.database.db
      .select({ until: authSessions.staffVerifiedUntil })
      .from(authSessions)
      .where(eq(authSessions.id, actor.sessionId!));
    return { verified, verifiedUntil: session.until, items: options };
  }
  async queue(actor: Principal, offset: number, organisationId?: string) {
    if (!organisationId) await this.platform(actor, 'profiles:confirm');
    else
      await this.access.resource(actor, 'profiles:confirm', {
        type: 'organisation',
        id: organisationId,
      });
    const rows = await this.database.db.execute(
      sql`select p.id,p.game_id as "gameId",p.handle,p.version,u.display_name as "playerName",g.name as "titleName" from player_game_profiles p join games g on g.id=p.game_id join users u on u.id=p.user_id where p.user_id<>${actor.userId} and p.handle is not null and p.confirmed_at is null and u.disabled_at is null and u.anonymised_at is null and g.published_at is not null and g.archived_at is null and (select e.action from player_profile_events e where e.profile_id=p.id order by e.profile_version desc limit 1) is distinct from 'rejected' and (${organisationId ?? null}::uuid is null or exists(select 1 from organisation_games a where a.organisation_id=${organisationId ?? null}::uuid and a.game_id=g.id and a.revoked_at is null)) order by p.created_at,p.id limit 21 offset ${offset}`,
    );
    return {
      items: rows.rows.slice(0, 20),
      hasMore: rows.rows.length > 20,
      offset,
    };
  }
  async review(
    actor: Principal,
    input: {
      profileId: string;
      version: number;
      decision: 'confirm' | 'reject';
      reason: string;
      organisationId?: string;
    },
  ) {
    const reason = this.reason(input.reason);
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [lookup] = await tx
        .select()
        .from(playerGameProfiles)
        .where(eq(playerGameProfiles.id, input.profileId));
      if (!lookup)
        throw new ForbiddenException('Profile review is unavailable');
      await this.reviewAccess(actor, lookup.gameId, input.organisationId, tx);
      await this.publishedTitle(lookup.gameId, tx);
      const [profile] = await tx
        .select()
        .from(playerGameProfiles)
        .where(eq(playerGameProfiles.id, input.profileId))
        .for('update');
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, profile.userId));
      if (profile.userId === actor.userId)
        throw new ForbiddenException('You cannot confirm your own handle');
      if (
        !user ||
        user.disabledAt ||
        user.anonymisedAt ||
        !user.emailVerifiedAt
      )
        throw new ConflictException('Player is unavailable');
      if (profile.version !== input.version || !profile.handle)
        throw new ConflictException('Profile changed; reload before reviewing');
      const [next] = await tx
        .update(playerGameProfiles)
        .set({
          confirmedBy: input.decision === 'confirm' ? actor.userId : null,
          confirmedAt: input.decision === 'confirm' ? new Date() : null,
          version: profile.version + 1,
        })
        .where(eq(playerGameProfiles.id, profile.id))
        .returning();
      await tx.insert(playerProfileEvents).values({
        profileId: next.id,
        profileVersion: next.version,
        actorId: actor.userId,
        action: input.decision === 'confirm' ? 'confirmed' : 'rejected',
        handle: profile.handle,
        reason,
      });
      await this.audit(
        tx,
        actor,
        `profile.${input.decision}`,
        profile.id,
        reason,
        { version: profile.version, handle: profile.handle },
        { version: next.version, organisationId: input.organisationId ?? null },
      );
      await this.eligibility.userChanged(
        tx,
        profile.userId,
        profile.gameId,
        'Staff changed handle confirmation; readiness must be rechecked',
        input.decision === 'reject',
      );
      return { saved: true, version: next.version };
    });
  }
  async detail(actor: Principal, gameId: string, offset: number) {
    await this.access.session(actor, false);
    const [profile] = await this.database.db
      .select()
      .from(playerGameProfiles)
      .where(
        and(
          eq(playerGameProfiles.userId, actor.userId),
          eq(playerGameProfiles.gameId, gameId),
        ),
      );
    if (!profile) throw new NotFoundException('Select this title first');
    const [title] = await this.database.db
      .select()
      .from(games)
      .where(eq(games.id, gameId));
    const u = actor.userId;
    const g = gameId;
    const run = async (query: ReturnType<typeof sql>) =>
      (await this.database.db.execute(query)).rows;
    const [
      memberships,
      participation,
      results,
      placements,
      awards,
      activity,
      eligibility,
      suspensions,
      history,
      totals,
    ] = await Promise.all([
      run(
        sql`select m.id,t.id as "teamId",t.name,t.state,m.created_at as "joinedAt",m.left_at as "leftAt" from team_members m join teams t on t.id=m.team_id where m.user_id=${u} and m.game_id=${g} order by m.created_at desc,m.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select e.id,t.name,t.category,e.progression,e.created_at as "acceptedAt" from entries e join tournaments t on t.id=e.tournament_id where e.game_id=${g} and exists(select 1 from roster_snapshots r join roster_players p on p.roster_id=r.id where r.entry_id=e.id and r.locked_at is not null and p.user_id=${u}) order by e.created_at desc,e.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select r.id,m.id as "matchId",t.name,t.category,s.score,s.points,s.placement,s.outcome,r.verified_at as "verifiedAt" from result_revisions r join matches m on m.id=r.match_id join tournaments t on t.id=r.tournament_id join result_scores s on s.result_revision_id=r.id join match_participants p on p.id=s.participant_id where t.game_id=${g} and r.state='verified' and m.state<>'cancelled' and exists(select 1 from match_lineups l join roster_players rp on rp.id=l.roster_player_id where l.participant_id=p.id and rp.user_id=${u}) order by r.verified_at desc,r.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select sr.id,t.name,t.category,sr.position,sr.points,ss.published_at as "publishedAt" from standing_rows sr join standing_snapshots ss on ss.id=sr.snapshot_id join tournaments t on t.id=sr.tournament_id where t.game_id=${g} and ss.final and ss.published_at is not null and ss.superseded_at is null and exists(select 1 from roster_snapshots r join roster_players p on p.roster_id=r.id where r.entry_id=sr.entry_id and r.locked_at is not null and p.user_id=${u}) order by ss.published_at desc,sr.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select a.id,a.type,a.category,t.name,i.name_snapshot as issuer,a.created_at as "createdAt",(a.team_id is not null) as "teamAward" from achievements a join tournaments t on t.id=a.tournament_id join achievement_issuers i on i.id=a.issuer_id join standing_snapshots ss on ss.id=a.basis_snapshot_id where t.game_id=${g} and a.revoked_at is null and i.revoked_at is null and ss.published_at is not null and ss.superseded_at is null and (a.user_id=${u} or (a.team_id is not null and exists(select 1 from standing_rows sr join entries e on e.id=sr.entry_id join roster_snapshots r on r.entry_id=e.id join roster_players p on p.roster_id=r.id where sr.snapshot_id=ss.id and e.team_id=a.team_id and r.locked_at is not null and p.user_id=${u}))) order by a.created_at desc,a.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select a.id,a.type,t.name as "teamName",a.occurred_at as "occurredAt" from team_activity a join teams t on t.id=a.team_id where t.game_id=${g} and exists(select 1 from team_members m where m.team_id=t.id and m.user_id=${u} and a.occurred_at>=m.created_at and (m.left_at is null or a.occurred_at<=m.left_at)) order by a.occurred_at desc,a.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select e.id,e.eligible,e.checkpoint,p.revision,e.created_at as "evaluatedAt",e.expires_at as "expiresAt",(e.team_id is not null) as "teamEvaluation" from eligibility_evaluations e join eligibility_policies p on p.id=e.policy_id where p.game_id=${g} and (e.user_id=${u} or exists(select 1 from team_members m where m.user_id=${u} and m.team_id=e.team_id and m.game_id=${g} and m.left_at is null)) order by e.created_at desc,e.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select s.id,s.reason,s.starts_at as "startsAt",s.ends_at as "endsAt",case when s.tournament_id is not null then 'tournament' when s.game_id is not null then 'title' else 'platform' end as scope from suspensions s where s.revoked_at is null and s.starts_at<=now() and (s.ends_at is null or s.ends_at>now()) and (s.user_id=${u} or exists(select 1 from team_members m where m.user_id=${u} and m.game_id=${g} and m.team_id=s.team_id and m.left_at is null)) and (s.game_id=${g} or (s.game_id is null and s.tournament_id is null) or exists(select 1 from tournaments t where t.id=s.tournament_id and t.game_id=${g})) order by s.starts_at desc,s.id limit 21 offset ${offset}`,
      ),
      run(
        sql`select e.id,e.action,e.handle,e.reason,e.profile_version as version,e.created_at as "createdAt" from player_profile_events e where e.profile_id=${profile.id} order by e.profile_version desc limit 21 offset ${offset}`,
      ),
      run(
        sql`select (select count(distinct r.match_id)::int from result_revisions r join tournaments t on t.id=r.tournament_id join matches m on m.id=r.match_id join match_participants p on p.match_id=r.match_id join result_scores sc on sc.result_revision_id=r.id and sc.participant_id=p.id where sc.outcome in ('win','loss','draw','placed') and t.game_id=${g} and r.state='verified' and m.state<>'cancelled' and m.started_at is not null and exists(select 1 from match_lineups l join roster_players rp on rp.id=l.roster_player_id where l.participant_id=p.id and rp.user_id=${u})) as "verifiedMatches",(select count(*)::int from team_members m join teams tm on tm.id=m.team_id where tm.state in ('active','at_risk') and m.game_id=${g} and m.user_id=${u} and m.left_at is null) as "activeTeams",(select profile_completed_at is not null from users where id=${u}) as "profileComplete",(select action from player_profile_events where profile_id=${profile.id} order by profile_version desc limit 1) as "lastAction"`,
      ),
    ]);
    const collections = {
      memberships,
      participation,
      results,
      placements,
      achievements: awards,
      activity,
      eligibility,
      suspensions,
      history,
    };
    return {
      profile: {
        id: profile.id,
        handle: profile.handle,
        version: profile.version,
        confirmedAt: profile.confirmedAt,
        status: profile.confirmedAt
          ? 'confirmed'
          : totals[0]?.lastAction === 'rejected'
            ? 'rejected'
            : 'pending',
      },
      title: this.projection(title),
      progress: {
        ...totals[0],
        handleEntered: !!profile.handle,
        handleConfirmed: !!profile.confirmedAt,
      },
      ...Object.fromEntries(
        Object.entries(collections).map(([key, rows]) => [
          key,
          rows.slice(0, 20),
        ]),
      ),
      offset,
      hasMore: Object.values(collections).some((rows) => rows.length > 20),
    };
  }
}
