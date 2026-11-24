import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService, type AccessScope } from '../access/access.service';
import { AdminService } from './admin.service';
import { StaffService, STAFF_CAPABILITIES, STAFF_LOCK } from './staff.service';
import type { Principal } from '../common/principal';
import {
  organisations,
  organisationMembers,
  organisationGames,
  games,
  users,
  permissionGrants,
  tournaments,
  matches,
  matchStaff,
  auditEvents,
  privilegedRecoveries,
  recoveryApprovals,
} from '../../lib/db/schema';

type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
export type Command = {
  action: string;
  id?: string;
  name?: string;
  slug?: string;
  userId?: string;
  gameId?: string;
  scope?: 'team' | 'tournament' | 'organisation';
  capability?: string;
  reason: string;
  decision?: 'approve' | 'reject';
};
const roles = [
  'host',
  'spectate',
  'broadcast',
  'audit',
  'verify',
  'resolve_dispute',
];
const roleCapabilities: Record<string, string> = {
  host: 'tournament:manage',
  spectate: 'broadcast:publish',
  broadcast: 'broadcast:publish',
  audit: 'scores:edit',
  verify: 'results:verify',
  resolve_dispute: 'disputes:resolve',
};
const uuid = (id?: string) => {
  if (
    !id ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  )
    throw new BadRequestException('Select a valid record');
  return id;
};
@Injectable()
export class GovernanceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly admin: AdminService,
    private readonly staff: StaffService,
  ) {}
  private async root(actor: Principal) {
    await this.admin.requireVerified(actor, 'staff:manage');
  }
  private async rootTx(tx: Tx, actor: Principal) {
    await this.access.session(actor, true, tx);
    const g = await tx
      .select({ id: permissionGrants.id })
      .from(permissionGrants)
      .where(
        and(
          eq(permissionGrants.userId, actor.userId),
          eq(permissionGrants.platformScope, true),
          eq(permissionGrants.capability, 'staff:manage'),
          sql`exists(select 1 from permission_grants a where a.user_id=${actor.userId} and a.platform_scope and a.capability='admin:access' and a.revoked_at is null)`,
          isNull(permissionGrants.revokedAt),
        ),
      );
    if (!g.length)
      throw new ForbiddenException('Platform management access required');
  }
  private async delegation(
    tx: Tx,
    actor: Principal,
    capability: string,
    scope: Exclude<AccessScope, { type: 'platform' }>,
  ) {
    const root = await tx.execute(
      sql`select 1 where exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='staff:manage' and p.revoked_at is null) and exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.platform_scope and p.capability='admin:access' and p.revoked_at is null)`,
    );
    if (!root.rows.length)
      await this.access.resource(actor, capability, scope, tx);
  }
  private audit(
    tx: Tx,
    actor: Principal,
    action: string,
    type: string,
    id: string,
    reason: string,
    details: Record<string, unknown> = {},
  ) {
    return tx.insert(auditEvents).values({
      actorId: actor.userId,
      actorKind: 'user',
      action,
      resourceType: type,
      resourceId: id,
      requestId: crypto.randomUUID(),
      reason,
      after: details,
    });
  }
  async publicOrganisations() {
    return {
      items: await this.database.db
        .select({
          id: organisations.id,
          name: organisations.name,
          slug: organisations.slug,
        })
        .from(organisations)
        .where(
          and(
            sql`${organisations.approvedAt} is not null`,
            isNull(organisations.suspendedAt),
          ),
        )
        .orderBy(organisations.name)
        .limit(100),
    };
  }
  async workspace(actor: Principal, platform = false) {
    if (platform) await this.root(actor);
    const orgs = await this.database.db
      .select()
      .from(organisations)
      .where(
        platform
          ? undefined
          : sql`${organisations.ownerId}=${actor.userId} or exists(select 1 from organisation_members m where m.organisation_id=${organisations.id} and m.user_id=${actor.userId} and m.left_at is null)`,
      )
      .orderBy(organisations.name)
      .limit(100);
    const items: {
      id: string;
      name: string;
      slug: string;
      status: string;
      canManage: boolean;
      titles: { id: string; gameId: string; name: string }[];
      staff: { id: string; userId: string; name: string; capability: string }[];
    }[] = [];
    for (const org of orgs) {
      const active = !!org.approvedAt && !org.suspendedAt;
      let canManage = false;
      if (active)
        try {
          await this.access.resource(actor, 'organisation:manage', {
            type: 'organisation',
            id: org.id,
          });
          canManage = true;
        } catch {
          /* Unauthorised records have no management actions. */
        }
      const titles = await this.database.db
        .select({
          id: organisationGames.id,
          gameId: games.id,
          name: games.name,
        })
        .from(organisationGames)
        .innerJoin(games, eq(games.id, organisationGames.gameId))
        .where(
          and(
            eq(organisationGames.organisationId, org.id),
            isNull(organisationGames.revokedAt),
            isNull(games.archivedAt),
          ),
        );
      const staff =
        platform || canManage
          ? await this.database.db
              .select({
                id: permissionGrants.id,
                userId: users.id,
                name: users.displayName,
                capability: permissionGrants.capability,
              })
              .from(permissionGrants)
              .innerJoin(users, eq(users.id, permissionGrants.userId))
              .where(
                and(
                  eq(permissionGrants.organisationId, org.id),
                  isNull(permissionGrants.revokedAt),
                ),
              )
          : [];
      items.push({
        id: org.id,
        name: org.name,
        slug: org.slug,
        status: org.suspendedAt
          ? 'suspended'
          : org.approvedAt
            ? 'approved'
            : 'pending',
        canManage: platform || canManage,
        titles,
        staff,
      });
    }
    const events = await this.database.db
      .select({
        id: tournaments.id,
        name: tournaments.name,
        category: tournaments.category,
      })
      .from(tournaments)
      .where(
        platform
          ? undefined
          : sql`${tournaments.ownerId}=${actor.userId} or exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.tournament_id=${tournaments.id} and p.capability='staff:assign' and p.revoked_at is null)`,
      )
      .limit(100);
    const scopedEvents: {
      id: string;
      name: string;
      category: string;
      matches: { id: string; ordinal: number; state: string }[];
      assignments: {
        id: string;
        matchId: string;
        userId: string;
        name: string;
        role: string;
      }[];
      staff: { id: string; userId: string; capability: string }[];
    }[] = [];
    for (const event of events) {
      try {
        await this.access.resource(actor, 'staff:assign', {
          type: 'tournament',
          id: event.id,
        });
        scopedEvents.push({
          ...event,
          matches: await this.database.db
            .select({
              id: matches.id,
              ordinal: matches.ordinal,
              state: matches.state,
            })
            .from(matches)
            .where(eq(matches.tournamentId, event.id))
            .limit(100),
          assignments: await this.database.db
            .select({
              id: matchStaff.id,
              matchId: matchStaff.matchId,
              userId: users.id,
              name: users.displayName,
              role: matchStaff.capability,
            })
            .from(matchStaff)
            .innerJoin(matches, eq(matches.id, matchStaff.matchId))
            .innerJoin(users, eq(users.id, matchStaff.userId))
            .where(
              and(
                eq(matches.tournamentId, event.id),
                isNull(matchStaff.revokedAt),
              ),
            )
            .limit(300),
          staff: await this.database.db
            .select({
              id: permissionGrants.id,
              userId: permissionGrants.userId,
              capability: permissionGrants.capability,
            })
            .from(permissionGrants)
            .where(
              and(
                eq(permissionGrants.tournamentId, event.id),
                isNull(permissionGrants.revokedAt),
              ),
            ),
        });
      } catch {
        /* Unauthorised records have no management actions. */
      }
    }
    return {
      organisations: items,
      tournaments: scopedEvents,
      titles: platform
        ? await this.database.db
            .select({ id: games.id, name: games.name })
            .from(games)
            .where(isNull(games.archivedAt))
            .limit(100)
        : [],
      people: platform
        ? await this.database.db
            .select({ id: users.id, name: users.displayName })
            .from(users)
            .where(
              and(
                isNull(users.disabledAt),
                isNull(users.anonymisedAt),
                sql`${users.emailVerifiedAt} is not null`,
              ),
            )
            .limit(100)
        : [],
      verified: await this.verified(actor),
      recoveries: platform
        ? await this.database.db
            .select({
              id: privilegedRecoveries.id,
              userId: privilegedRecoveries.userId,
              name: users.displayName,
              state: privilegedRecoveries.state,
              approvals: sql<
                { name: string; decision: string }[]
              >`coalesce((select jsonb_agg(jsonb_build_object('name', u.display_name, 'decision', a.decision) order by a.created_at) from recovery_approvals a join users u on u.id=a.reviewer_id where a.recovery_id=${privilegedRecoveries.id}), '[]'::jsonb)`,
              publicKeyHash: privilegedRecoveries.publicKeyHash,
              credentials: privilegedRecoveries.approvedCredentials,
              expiresAt: privilegedRecoveries.expiresAt,
            })
            .from(privilegedRecoveries)
            .innerJoin(users, eq(users.id, privilegedRecoveries.userId))
            .orderBy(privilegedRecoveries.createdAt)
            .limit(100)
        : [],
    };
  }
  private async verified(actor: Principal) {
    try {
      await this.access.session(actor);
      return true;
    } catch {
      return false;
    }
  }
  async people(
    actor: Principal,
    scope: { type: 'organisation' | 'tournament'; id: string },
    email: string,
  ) {
    // Authorise the resource before looking up any account information.
    await this.access.resource(actor, 'staff:assign', scope);
    const items = await this.database.db
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .where(
        and(
          sql`lower(${users.email})=${email.trim().toLowerCase()}`,
          isNull(users.disabledAt),
          isNull(users.anonymisedAt),
          sql`${users.emailVerifiedAt} is not null`,
        ),
      )
      .limit(1);
    return { items };
  }
  async check(
    actor: Principal,
    scope: Exclude<AccessScope, { type: 'platform' }>,
    capability: string,
  ) {
    await this.access.resource(actor, capability, scope);
    return { allowed: true };
  }
  private async conflict(tx: Tx, matchId: string, userId: string) {
    const result = await tx.execute(
      sql`select 1 where exists(select 1 from match_participants p join entries e on e.id=p.entry_id join teams t on t.id=e.team_id where p.match_id=${matchId} and (t.owner_id=${userId} or exists(select 1 from team_members m where m.team_id=t.id and m.user_id=${userId} and m.left_at is null) or exists(select 1 from roster_players r where r.roster_id=p.roster_id and r.user_id=${userId})))`,
    );
    return result.rows.length > 0;
  }
  async matchPermission(
    actor: Principal,
    matchId: string,
    role: string,
    db?: Tx,
  ) {
    const tx = db ?? this.database.db;
    if (!roles.includes(role))
      throw new ForbiddenException('Unknown match role');
    await this.access.session(actor, true, tx);
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId));
    if (!match) throw new ForbiddenException('Match access denied');
    // Recheck title/organisation state independently of who assigned this role.
    const event = (
      await tx
        .select()
        .from(tournaments)
        .where(eq(tournaments.id, match.tournamentId))
    )[0];
    const title = (
      await tx.select().from(games).where(eq(games.id, event.gameId))
    )[0];
    if (!title || title.archivedAt)
      throw new ForbiddenException('Title is unavailable');
    if (
      ['cancelled', 'archived'].includes(event.state) ||
      match.state === 'cancelled'
    )
      throw new ForbiddenException('Match is unavailable');
    if (event.organisationId) {
      const org = (
        await tx
          .select()
          .from(organisations)
          .where(eq(organisations.id, event.organisationId))
      )[0];
      const titles = await tx
        .select()
        .from(organisationGames)
        .where(
          and(
            eq(organisationGames.organisationId, org.id),
            eq(organisationGames.gameId, event.gameId),
            isNull(organisationGames.revokedAt),
          ),
        );
      if (!org.approvedAt || org.suspendedAt || !titles.length)
        throw new ForbiddenException('Publisher title is not authorised');
    }
    const assigned = await tx
      .select()
      .from(matchStaff)
      .where(
        and(
          eq(matchStaff.matchId, matchId),
          eq(matchStaff.userId, actor.userId),
          eq(matchStaff.capability, role),
          isNull(matchStaff.revokedAt),
        ),
      );
    if (!assigned.length)
      throw new ForbiddenException('This match role is not assigned');
    if (
      ['audit', 'verify', 'resolve_dispute'].includes(role) &&
      (await this.conflict(tx as Tx, matchId, actor.userId))
    )
      throw new ForbiddenException('An independent staff member is required');
    if (role === 'verify') {
      const own = await tx.execute(
        sql`select 1 where exists(select 1 from match_staff s where s.match_id=${matchId} and s.user_id=${actor.userId} and s.capability='audit' and s.revoked_at is null) or exists(select 1 from result_revisions r where r.match_id=${matchId} and r.entered_by=${actor.userId})`,
      );
      if (own.rows.length)
        throw new ForbiddenException(
          'A different staff member must verify this result',
        );
    }
    return { allowed: true };
  }
  async command(actor: Principal, c: Command) {
    const reason = c.reason.trim();
    if (reason.length < 8 || reason.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    const rootActions = [
      'organisation_create',
      'organisation_approve',
      'organisation_suspend',
      'organisation_restore',
      'title_allow',
      'title_revoke',
      'recovery_decide',
    ];
    if (rootActions.includes(c.action)) await this.root(actor);
    else await this.access.session(actor);
    const actions = [
      ...rootActions,
      'organisation_profile',
      'member_remove',
      'resource_grant',
      'resource_revoke',
      'match_assign',
      'match_revoke',
    ];
    if (!actions.includes(c.action))
      throw new BadRequestException('Unknown command');
    if (['organisation_profile', 'member_remove'].includes(c.action))
      await this.access.resource(
        actor,
        c.action === 'member_remove' ? 'staff:assign' : 'organisation:manage',
        { type: 'organisation', id: uuid(c.id) },
      );
    if (['resource_grant', 'resource_revoke'].includes(c.action)) {
      if (
        !c.scope ||
        !c.capability ||
        !STAFF_CAPABILITIES[c.scope].includes(c.capability)
      )
        throw new BadRequestException('Choose a scoped permission');
      await this.access.resource(
        actor,
        c.scope === 'team' ? 'team:manage' : 'staff:assign',
        { type: c.scope, id: uuid(c.id) },
      );
    }
    if (['match_assign', 'match_revoke'].includes(c.action)) {
      const [m] = await this.database.db
        .select()
        .from(matches)
        .where(eq(matches.id, uuid(c.id)));
      if (!m) throw new ForbiddenException('Match access denied');
      await this.access.resource(actor, 'staff:assign', {
        type: 'tournament',
        id: m.tournamentId,
      });
    }
    const targetUser = c.userId
      ? (
          await this.database.db
            .select()
            .from(users)
            .where(eq(users.id, uuid(c.userId)))
        )[0]
      : undefined;
    const target =
      ['organisation_create', 'resource_grant', 'match_assign'].includes(
        c.action,
      ) && c.userId
        ? await this.staff.eligible(uuid(c.userId))
        : undefined;
    if (c.action === 'organisation_create') {
      if (
        !targetUser ||
        !c.name?.trim() ||
        !c.slug ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.slug)
      )
        throw new BadRequestException('Choose a name, slug and owner');
      return this.database.db.transaction(async (tx) => {
        await tx.execute(STAFF_LOCK);
        await this.rootTx(tx, actor);
        await this.staff.trust(tx, target!);
        const [org] = await tx
          .insert(organisations)
          .values({
            name: c.name!.trim(),
            slug: c.slug!,
            ownerId: targetUser.id,
          })
          .onConflictDoNothing()
          .returning();
        if (!org)
          throw new ConflictException('Organisation slug already exists');
        await tx
          .insert(organisationMembers)
          .values({ organisationId: org.id, userId: targetUser.id });
        await this.audit(
          tx,
          actor,
          'organisation.created',
          'organisation',
          org.id,
          reason,
        );
        return { id: org.id };
      });
    }
    const id = uuid(c.id);
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      if (rootActions.includes(c.action)) await this.rootTx(tx, actor);
      if (
        [
          'organisation_approve',
          'organisation_suspend',
          'organisation_restore',
          'organisation_profile',
          'title_allow',
          'title_revoke',
          'member_remove',
        ].includes(c.action)
      ) {
        const [org] = await tx
          .select()
          .from(organisations)
          .where(eq(organisations.id, id))
          .for('update');
        if (!org) throw new BadRequestException('Organisation not found');
        if (!rootActions.includes(c.action))
          await this.access.resource(
            actor,
            c.action === 'member_remove'
              ? 'staff:assign'
              : 'organisation:manage',
            { type: 'organisation', id },
            tx,
          );
        if (c.action === 'organisation_approve')
          await tx
            .update(organisations)
            .set({
              approvedBy: actor.userId,
              approvedAt: new Date(),
              version: org.version + 1,
            })
            .where(eq(organisations.id, id));
        else if (
          c.action === 'organisation_suspend' ||
          c.action === 'organisation_restore'
        )
          await tx
            .update(organisations)
            .set({
              suspendedAt:
                c.action === 'organisation_suspend' ? new Date() : null,
              version: org.version + 1,
            })
            .where(eq(organisations.id, id));
        else if (c.action === 'organisation_profile') {
          if (!c.name?.trim())
            throw new BadRequestException('Name is required');
          await tx
            .update(organisations)
            .set({ name: c.name.trim(), version: org.version + 1 })
            .where(eq(organisations.id, id));
        } else if (c.action === 'member_remove') {
          if (!targetUser || targetUser.id === org.ownerId)
            throw new ForbiddenException(
              'The organisation owner cannot be removed',
            );
          await tx
            .update(organisationMembers)
            .set({ leftAt: new Date() })
            .where(
              and(
                eq(organisationMembers.organisationId, id),
                eq(organisationMembers.userId, targetUser.id),
                isNull(organisationMembers.leftAt),
              ),
            );
          await tx
            .update(permissionGrants)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(permissionGrants.organisationId, id),
                eq(permissionGrants.userId, targetUser.id),
                isNull(permissionGrants.revokedAt),
              ),
            );
        } else {
          const gameId = uuid(c.gameId);
          const [game] = await tx
            .select()
            .from(games)
            .where(eq(games.id, gameId));
          if (!game || game.archivedAt)
            throw new BadRequestException('Active title required');
          if (!org.approvedAt || org.suspendedAt)
            throw new ForbiddenException('Organisation is not active');
          if (c.action === 'title_allow')
            await tx
              .insert(organisationGames)
              .values({ organisationId: id, gameId, approvedBy: actor.userId })
              .onConflictDoNothing();
          else
            await tx
              .update(organisationGames)
              .set({ revokedAt: new Date() })
              .where(
                and(
                  eq(organisationGames.organisationId, id),
                  eq(organisationGames.gameId, gameId),
                  isNull(organisationGames.revokedAt),
                ),
              );
        }
        await this.audit(tx, actor, c.action, 'organisation', id, reason, {
          targetUserId: c.userId ?? null,
          gameId: c.gameId ?? null,
        });
        return { changed: true };
      }
      if (c.action === 'resource_grant' || c.action === 'resource_revoke') {
        if (
          !c.scope ||
          !c.capability ||
          !targetUser ||
          !STAFF_CAPABILITIES[c.scope].includes(c.capability)
        )
          throw new BadRequestException(
            'Choose a valid scoped permission and account',
          );
        if (targetUser.id === actor.userId)
          throw new ForbiddenException('Self-assignment is not allowed');
        const scope = { type: c.scope, id };
        await this.access.resource(
          actor,
          c.scope === 'team' ? 'team:manage' : 'staff:assign',
          scope,
          tx,
        );
        await this.delegation(tx, actor, c.capability, scope);
        const field =
          c.scope === 'team'
            ? permissionGrants.teamId
            : c.scope === 'organisation'
              ? permissionGrants.organisationId
              : permissionGrants.tournamentId;
        if (c.action === 'resource_grant') {
          await this.staff.trust(tx, target!);
          if (c.scope === 'organisation')
            await tx
              .insert(organisationMembers)
              .values({ organisationId: id, userId: targetUser.id })
              .onConflictDoNothing();
          await tx
            .insert(permissionGrants)
            .values({
              userId: targetUser.id,
              capability: c.capability,
              grantedBy: actor.userId,
              teamId: c.scope === 'team' ? id : null,
              organisationId: c.scope === 'organisation' ? id : null,
              tournamentId: c.scope === 'tournament' ? id : null,
            })
            .onConflictDoNothing();
        } else
          await tx
            .update(permissionGrants)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(field, id),
                eq(permissionGrants.userId, targetUser.id),
                eq(permissionGrants.capability, c.capability),
                isNull(permissionGrants.revokedAt),
              ),
            );
        await this.audit(tx, actor, c.action, c.scope, id, reason, {
          userId: targetUser.id,
          capability: c.capability,
        });
        return { changed: true };
      }
      if (c.action === 'match_assign' || c.action === 'match_revoke') {
        if (!targetUser || !c.capability || !roles.includes(c.capability))
          throw new BadRequestException('Choose a match role and account');
        const [match] = await tx
          .select()
          .from(matches)
          .where(eq(matches.id, id))
          .for('update');
        if (!match) throw new BadRequestException('Match not found');
        await this.access.resource(
          actor,
          'staff:assign',
          { type: 'tournament', id: match.tournamentId },
          tx,
        );
        await this.delegation(tx, actor, roleCapabilities[c.capability], {
          type: 'tournament',
          id: match.tournamentId,
        });
        if (c.action === 'match_assign') {
          if (match.scheduledAt && match.scheduledEndAt) {
            const overlap = await tx.execute(
              sql`select 1 from matches m join match_staff ms on ms.match_id=m.id where ms.user_id=${targetUser.id} and ms.revoked_at is null and m.id<>${match.id} and m.state<>'cancelled' and m.scheduled_at<${match.scheduledEndAt.toISOString()}::timestamptz and m.scheduled_end_at>${match.scheduledAt.toISOString()}::timestamptz limit 1`,
            );
            if (overlap.rows.length)
              throw new ConflictException(
                'Staff member is already assigned to an overlapping match',
              );
          }
          if (
            ['audit', 'verify', 'resolve_dispute'].includes(c.capability) &&
            (await this.conflict(tx, id, targetUser.id))
          )
            throw new ForbiddenException('Choose an independent reviewer');
          if (['audit', 'verify'].includes(c.capability)) {
            const opposite = c.capability === 'audit' ? 'verify' : 'audit';
            const conflict = await tx
              .select()
              .from(matchStaff)
              .where(
                and(
                  eq(matchStaff.matchId, id),
                  eq(matchStaff.userId, targetUser.id),
                  eq(matchStaff.capability, opposite),
                  isNull(matchStaff.revokedAt),
                ),
              );
            if (conflict.length)
              throw new ForbiddenException(
                'Score entry and verification require different staff',
              );
          }
          if (c.capability === 'verify') {
            const own = await tx.execute(
              sql`select 1 from result_revisions where match_id=${id} and entered_by=${targetUser.id} limit 1`,
            );
            if (own.rows.length)
              throw new ForbiddenException(
                'Choose a different result verifier',
              );
          }
          await this.staff.trust(tx, target!);
          await tx
            .insert(matchStaff)
            .values({
              matchId: id,
              userId: targetUser.id,
              capability: c.capability,
              assignedBy: actor.userId,
            })
            .onConflictDoNothing();
        } else
          await tx
            .update(matchStaff)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(matchStaff.matchId, id),
                eq(matchStaff.userId, targetUser.id),
                eq(matchStaff.capability, c.capability),
                isNull(matchStaff.revokedAt),
              ),
            );
        await this.audit(tx, actor, c.action, 'match', id, reason, {
          userId: targetUser.id,
          role: c.capability,
        });
        return { changed: true };
      }
      if (c.action === 'recovery_decide') {
        const [review] = await tx
          .select()
          .from(privilegedRecoveries)
          .where(eq(privilegedRecoveries.id, id))
          .for('update');
        if (
          !review ||
          review.expiresAt <= new Date() ||
          ['rejected', 'consumed'].includes(review.state)
        )
          throw new ConflictException('Review is closed or expired');
        if (review.userId === actor.userId)
          throw new ForbiddenException('You cannot review your own recovery');
        if (!['approve', 'reject'].includes(c.decision ?? ''))
          throw new BadRequestException('Choose approve or reject');
        await tx
          .insert(recoveryApprovals)
          .values({
            recoveryId: id,
            reviewerId: actor.userId,
            decision: c.decision!,
            reason,
          })
          .onConflictDoUpdate({
            target: [
              recoveryApprovals.recoveryId,
              recoveryApprovals.reviewerId,
            ],
            set: { decision: c.decision!, reason, createdAt: new Date() },
          });
        const decisions = await tx
          .select()
          .from(recoveryApprovals)
          .where(eq(recoveryApprovals.recoveryId, id));
        const state = decisions.some((d) => d.decision === 'reject')
          ? 'rejected'
          : decisions.filter((d) => d.decision === 'approve').length >= 2
            ? 'approved'
            : 'pending';
        await tx
          .update(privilegedRecoveries)
          .set({ state })
          .where(eq(privilegedRecoveries.id, id));
        await this.audit(
          tx,
          actor,
          'recovery.reviewed',
          'recovery',
          id,
          reason,
          { decision: c.decision, state },
        );
        return { state };
      }
      throw new BadRequestException('Unknown command');
    });
  }
}
