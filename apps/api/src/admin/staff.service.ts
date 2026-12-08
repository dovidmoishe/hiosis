import { sessionIsCurrent } from '../auth/session-lifetime';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq, isNull, ilike, or, sql } from 'drizzle-orm';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseService } from '../../lib/db/database.service';
import {
  auditEvents,
  authIdentities,
  permissionGrants,
  users,
  teams,
  tournaments,
  organisations,
  organisationMembers,
  staffPasskeyCounters,
} from '../../lib/db/schema';
import { AdminService } from './admin.service';
import { TurnkeyGateway } from '../auth/turnkey.gateway';
import type { Principal } from '../common/principal';

export const STAFF_CAPABILITIES = {
  platform: [
    'admin:access',
    'staff:read',
    'staff:manage',
    'audit:read',
    'operations:read',
    'titles:manage',
    'profiles:confirm',
    'eligibility:manage',
  ],
  team: ['team:manage'],
  tournament: [
    'tournament:manage',
    'staff:assign',
    'broadcast:publish',
    'scores:edit',
    'results:verify',
    'disputes:resolve',
    'achievements:issue',
  ],
  organisation: [
    'organisation:manage',
    'staff:assign',
    'tournaments:create',
    'profiles:confirm',
  ],
};
export type GrantInput = {
  userId: string;
  capability: string;
  scope: keyof typeof STAFF_CAPABILITIES;
  scopeId?: string;
  reason: string;
};
export const STAFF_LOCK = sql`select pg_advisory_xact_lock(hashtext('hiosis:staff-management'))`;

@Injectable()
export class StaffService {
  constructor(
    private readonly database: DatabaseService,
    private readonly admin: AdminService,
    private readonly turnkey: TurnkeyGateway,
  ) {}

  async search(actor: Principal, query: string) {
    await this.admin.requireVerified(actor, 'staff:manage');
    const pattern = `%${query.replace(/[\\%_]/g, '')}%`;
    const items = await this.database.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(
        and(
          isNull(users.disabledAt),
          isNull(users.anonymisedAt),
          or(
            ilike(users.displayName, pattern),
            eq(users.email, query.toLowerCase()),
          ),
        ),
      )
      .orderBy(users.displayName, users.id)
      .limit(20);
    return { items };
  }
  catalog() {
    return STAFF_CAPABILITIES;
  }

  async eligible(userId: string) {
    const [record] = await this.database.db
      .select({ user: users, identity: authIdentities })
      .from(users)
      .innerJoin(authIdentities, eq(authIdentities.userId, users.id))
      .where(
        and(
          eq(users.id, userId),
          isNull(users.disabledAt),
          isNull(users.anonymisedAt),
          isNull(authIdentities.revokedAt),
        ),
      );
    if (!record || !record.user.emailVerifiedAt)
      throw new BadRequestException('Select an active verified account');
    const provider = await this.turnkey.user(
      record.identity.turnkeyOrganisationId,
      record.identity.turnkeyUserId,
    );
    if (
      !provider.authenticators.some(
        (a) => a.credential.type === 'CREDENTIAL_TYPE_WEBAUTHN_AUTHENTICATOR',
      )
    )
      throw new BadRequestException('This account must enrol a passkey first');
    return { ...record, authenticators: provider.authenticators };
  }
  async trust(
    tx: Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0],
    target: Awaited<ReturnType<StaffService['eligible']>>,
  ) {
    const [current] = await tx
      .select()
      .from(users)
      .where(eq(users.id, target.user.id))
      .for('update');
    const [identity] = await tx
      .select()
      .from(authIdentities)
      .where(eq(authIdentities.id, target.identity.id))
      .for('share');
    if (
      !current ||
      current.disabledAt ||
      current.anonymisedAt ||
      !current.emailVerifiedAt ||
      !identity ||
      identity.revokedAt
    )
      throw new BadRequestException('Select an active verified account');
    const existing = await tx
      .select({ id: staffPasskeyCounters.id })
      .from(staffPasskeyCounters)
      .where(eq(staffPasskeyCounters.userId, target.user.id));
    if (existing.length) return;
    for (const credential of target.authenticators.filter(
      (a) => a.credential.type === 'CREDENTIAL_TYPE_WEBAUTHN_AUTHENTICATOR',
    ))
      await tx
        .insert(staffPasskeyCounters)
        .values({
          userId: target.user.id,
          credentialId: credential.credentialId,
          publicKeyHash: createHash('sha256')
            .update(credential.credential.publicKey)
            .digest('hex'),
          counter: 0,
        })
        .onConflictDoNothing();
  }
  private validate(input: GrantInput) {
    if (!STAFF_CAPABILITIES[input.scope]?.includes(input.capability))
      throw new BadRequestException('Permission is not valid for this scope');
    if ((input.scope === 'platform') === Boolean(input.scopeId))
      throw new BadRequestException('Select the correct resource scope');
    if (input.reason.trim().length < 8)
      throw new BadRequestException('Provide a reason for this change');
  }
  private async checkManager(
    tx: Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0],
    actor: Principal,
  ) {
    const result = await tx.execute(
      sql`select s.id from auth_sessions s join users u on u.id=s.user_id join auth_identities i on i.id=s.identity_id where s.id=${actor.sessionId} and s.user_id=${actor.userId} and s.revoked_at is null and ${sessionIsCurrent(sql`s.expires_at`)} and s.staff_verified_until>clock_timestamp() and u.disabled_at is null and u.anonymised_at is null and i.revoked_at is null and exists (select 1 from permission_grants p where p.user_id=u.id and p.platform_scope and p.capability='admin:access' and p.revoked_at is null) and exists (select 1 from permission_grants p where p.user_id=u.id and p.platform_scope and p.capability='staff:manage' and p.revoked_at is null)`,
    );
    if (!result.rows.length)
      throw new ForbiddenException(
        'Staff management access expired or was revoked',
      );
  }
  async grant(actor: Principal, input: GrantInput, requestId: string) {
    this.validate(input);
    if (actor.userId === input.userId)
      throw new ForbiddenException('You cannot grant permissions to yourself');
    await this.admin.requireVerified(actor, 'staff:manage');
    const target = await this.eligible(input.userId);
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.checkManager(tx, actor);
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, input.userId))
        .for('share');
      const [identity] = await tx
        .select()
        .from(authIdentities)
        .where(eq(authIdentities.id, target.identity.id))
        .for('share');
      if (user.disabledAt || user.anonymisedAt || identity.revokedAt)
        throw new ConflictException('Account access changed. Try again.');
      if (input.scope !== 'platform') {
        const table =
          input.scope === 'team'
            ? teams
            : input.scope === 'tournament'
              ? tournaments
              : organisations;
        const found = await tx
          .select({ id: table.id })
          .from(table)
          .where(eq(table.id, input.scopeId!));
        if (!found.length) throw new BadRequestException('Resource not found');
      }
      await this.trust(tx, target);
      if (input.scope === 'organisation')
        await tx
          .insert(organisationMembers)
          .values({ organisationId: input.scopeId!, userId: input.userId })
          .onConflictDoNothing();
      const scope = {
        platformScope: input.scope === 'platform',
        teamId: input.scope === 'team' ? input.scopeId : null,
        tournamentId: input.scope === 'tournament' ? input.scopeId : null,
        organisationId: input.scope === 'organisation' ? input.scopeId : null,
      };
      const [grant] = await tx
        .insert(permissionGrants)
        .values({
          userId: input.userId,
          capability: input.capability,
          grantedBy: actor.userId,
          ...scope,
        })
        .onConflictDoNothing()
        .returning();
      if (!grant) return { changed: false };
      await tx.insert(auditEvents).values({
        actorKind: 'user',
        actorId: actor.userId,
        action: 'staff.permission_granted',
        resourceType: 'permission_grant',
        resourceId: grant.id,
        requestId,
        reason: input.reason.trim(),
        after: {
          userId: input.userId,
          capability: input.capability,
          ...scope,
        },
      });
      return { changed: true };
    });
  }
  async revoke(
    actor: Principal,
    grantId: string,
    reason: string,
    requestId: string,
  ) {
    if (reason.trim().length < 8)
      throw new BadRequestException('Provide a reason for this change');
    await this.admin.requireVerified(actor, 'staff:manage');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.checkManager(tx, actor);
      const [grant] = await tx
        .select()
        .from(permissionGrants)
        .where(eq(permissionGrants.id, grantId))
        .for('update');
      if (!grant) throw new BadRequestException('Permission not found');
      if (grant.revokedAt) return { changed: false };
      if (
        grant.platformScope &&
        ['admin:access', 'staff:manage'].includes(grant.capability)
      ) {
        const survivors = await tx.execute(
          sql`select u.id from users u where u.disabled_at is null and u.anonymised_at is null and u.id <> ${grant.userId} and exists (select 1 from auth_identities i where i.user_id=u.id and i.revoked_at is null) and exists (select 1 from permission_grants p where p.user_id=u.id and p.platform_scope and p.capability='admin:access' and p.revoked_at is null) and exists (select 1 from permission_grants p where p.user_id=u.id and p.platform_scope and p.capability='staff:manage' and p.revoked_at is null)`,
        );
        if (!survivors.rows.length)
          throw new ConflictException(
            'Keep at least one administrator with staff management access',
          );
      }
      await tx
        .update(permissionGrants)
        .set({ revokedAt: new Date() })
        .where(eq(permissionGrants.id, grant.id));
      await tx.insert(auditEvents).values({
        actorKind: 'user',
        actorId: actor.userId,
        action: 'staff.permission_revoked',
        resourceType: 'permission_grant',
        resourceId: grant.id,
        requestId,
        reason: reason.trim(),
        before: {
          userId: grant.userId,
          capability: grant.capability,
          platformScope: grant.platformScope,
          teamId: grant.teamId,
          tournamentId: grant.tournamentId,
          organisationId: grant.organisationId,
        },
      });
      return { changed: true };
    });
  }
  async bootstrap(userId: string, reason: string) {
    if (!/^[0-9a-f-]{36}$/i.test(userId) || reason.trim().length < 8)
      throw new BadRequestException(
        'An existing user UUID and reason are required',
      );
    const target = await this.eligible(userId);
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const existing = await tx
        .select({ id: permissionGrants.id })
        .from(permissionGrants)
        .where(
          and(
            eq(permissionGrants.platformScope, true),
            eq(permissionGrants.capability, 'admin:access'),
            isNull(permissionGrants.revokedAt),
          ),
        );
      if (existing.length)
        throw new ConflictException(
          'Administration already provisioned; use staff management',
        );
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('share');
      const [identity] = await tx
        .select()
        .from(authIdentities)
        .where(eq(authIdentities.id, target.identity.id))
        .for('share');
      if (user.disabledAt || user.anonymisedAt || identity.revokedAt)
        throw new ConflictException('Account access changed');
      await this.trust(tx, target);
      for (const capability of STAFF_CAPABILITIES.platform) {
        const [grant] = await tx
          .insert(permissionGrants)
          .values({
            userId,
            capability,
            platformScope: true,
            grantedBy: userId,
          })
          .onConflictDoNothing()
          .returning();
        if (grant)
          await tx.insert(auditEvents).values({
            actorKind: 'system',
            action: 'staff.initial_administrator',
            resourceType: 'permission_grant',
            resourceId: grant.id,
            requestId: randomUUID(),
            reason: reason.trim(),
            after: { userId, capability, provisioning: 'operator_cli' },
          });
      }
      return { provisioned: true };
    });
  }
}
