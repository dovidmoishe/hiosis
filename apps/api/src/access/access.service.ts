import { sessionIsCurrent } from '../auth/session-lifetime';
import { ForbiddenException, Injectable, Module } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseModule } from '../../lib/db/database.module';
import { DatabaseService } from '../../lib/db/database.service';
import {
  permissionGrants,
  teams,
  tournaments,
  organisations,
  organisationMembers,
  organisationGames,
  games,
} from '../../lib/db/schema';

import type { Principal } from '../common/principal';
type Db =
  | DatabaseService['db']
  | Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
export type AccessScope =
  | { type: 'platform' }
  | { type: 'team' | 'tournament' | 'organisation'; id: string };

@Injectable()
export class AccessService {
  constructor(private readonly database: DatabaseService) {}
  async capabilities(userId: string, scope: AccessScope): Promise<string[]> {
    // Exact scopes only. Resource grants never become global access.
    const filter =
      scope.type === 'platform'
        ? eq(permissionGrants.platformScope, true)
        : scope.type === 'team'
          ? eq(permissionGrants.teamId, scope.id)
          : scope.type === 'tournament'
            ? eq(permissionGrants.tournamentId, scope.id)
            : eq(permissionGrants.organisationId, scope.id);
    const grants = await this.database.db
      .select({ capability: permissionGrants.capability })
      .from(permissionGrants)
      .where(
        and(
          eq(permissionGrants.userId, userId),
          isNull(permissionGrants.revokedAt),
          filter,
        ),
      );
    return [...new Set(grants.map((g) => g.capability))].sort();
  }
  async session(actor: Principal, staff = true, db: Db = this.database.db) {
    const result = await db.execute(
      sql`select s.id from auth_sessions s join users u on u.id=s.user_id join auth_identities i on i.id=s.identity_id where s.id=${actor.sessionId ?? '00000000-0000-0000-0000-000000000000'} and s.user_id=${actor.userId} and s.revoked_at is null and ${sessionIsCurrent(sql`s.expires_at`)} and (${!staff} or s.staff_verified_until>clock_timestamp()) and u.disabled_at is null and u.anonymised_at is null and i.revoked_at is null`,
    );
    if (!result.rows.length)
      throw new ForbiddenException('Verify your passkey or sign in again');
  }
  async resource(
    actor: Principal,
    capability: string,
    scope: Exclude<AccessScope, { type: 'platform' }>,
    db: Db = this.database.db,
  ) {
    await this.session(actor, scope.type !== 'team', db);
    const allowed: Record<string, string[]> = {
      team: ['team:manage'],
      organisation: [
        'organisation:manage',
        'profiles:confirm',
        'staff:assign',
        'tournaments:create',
      ],
      tournament: [
        'tournament:manage',
        'staff:assign',
        'broadcast:publish',
        'scores:edit',
        'results:verify',
        'disputes:resolve',
        'achievements:issue',
      ],
    };
    if (!allowed[scope.type].includes(capability))
      throw new ForbiddenException('Permission is invalid for this resource');
    const platform = await db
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
    const table =
      scope.type === 'team'
        ? teams
        : scope.type === 'organisation'
          ? organisations
          : tournaments;
    const [record] = await db
      .select()
      .from(table)
      .where(eq(table.id, scope.id));
    if (!record) throw new ForbiddenException('Resource access denied');
    if (scope.type === 'organisation') {
      const [org] = await db
        .select()
        .from(organisations)
        .where(eq(organisations.id, scope.id));
      if (!org.approvedAt || org.suspendedAt)
        throw new ForbiddenException('Organisation is not active');
      const members = await db
        .select({ id: organisationMembers.id })
        .from(organisationMembers)
        .where(
          and(
            eq(organisationMembers.organisationId, org.id),
            eq(organisationMembers.userId, actor.userId),
            isNull(organisationMembers.leftAt),
          ),
        );
      if (!platform.length && org.ownerId !== actor.userId && !members.length)
        throw new ForbiddenException('Organisation membership required');
    }
    if (scope.type === 'tournament') {
      const [event] = await db
        .select()
        .from(tournaments)
        .where(eq(tournaments.id, scope.id));
      const title = (
        await db.select().from(games).where(eq(games.id, event.gameId))
      )[0];
      if (!title || title.archivedAt)
        throw new ForbiddenException('Title is unavailable');
      if (['cancelled', 'archived'].includes(event.state))
        throw new ForbiddenException('Tournament is closed');
      if (event.organisationId) {
        const valid = await db
          .select({ id: organisationGames.id })
          .from(organisationGames)
          .innerJoin(
            organisations,
            eq(organisations.id, organisationGames.organisationId),
          )
          .innerJoin(games, eq(games.id, organisationGames.gameId))
          .where(
            and(
              eq(organisationGames.organisationId, event.organisationId),
              eq(organisationGames.gameId, event.gameId),
              isNull(organisationGames.revokedAt),
              isNull(organisations.suspendedAt),
              sql`${organisations.approvedAt} is not null`,
              isNull(games.archivedAt),
            ),
          );
        if (!valid.length)
          throw new ForbiddenException('Publisher title is not authorised');
      }
      if (event.category === 'official') {
        // Official owners have no implicit staff authority.
      } else if (event.ownerId === actor.userId) {
        if (event.organisationId)
          await this.resource(
            actor,
            'tournaments:create',
            { type: 'organisation', id: event.organisationId },
            db,
          );
        return;
      }
    } else if (record.ownerId === actor.userId) return;
    if (
      platform.length &&
      [
        'team:manage',
        'organisation:manage',
        'tournaments:create',
        'tournament:manage',
        'staff:assign',
      ].includes(capability)
    ) {
      await this.session(actor, true, db);
      return;
    }
    if (scope.type === 'team') await this.session(actor, true, db);
    const field =
      scope.type === 'team'
        ? permissionGrants.teamId
        : scope.type === 'organisation'
          ? permissionGrants.organisationId
          : permissionGrants.tournamentId;
    const grants = await db
      .select({ id: permissionGrants.id })
      .from(permissionGrants)
      .where(
        and(
          eq(permissionGrants.userId, actor.userId),
          eq(field, scope.id),
          eq(permissionGrants.capability, capability),
          isNull(permissionGrants.revokedAt),
        ),
      );
    if (!grants.length) throw new ForbiddenException('Resource access denied');
  }
  async require(
    userId: string,
    capability: string,
    scope: AccessScope,
  ): Promise<void> {
    if (!(await this.capabilities(userId, scope)).includes(capability))
      throw new ForbiddenException('Access denied');
  }
}

@Module({
  imports: [DatabaseModule],
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}
