import { sessionIsCurrent } from '../auth/session-lifetime';
import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, ECDH } from 'node:crypto';
import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { DatabaseService } from '../../lib/db/database.service';
import {
  authIdentities,
  authSessions,
  auditEvents,
  matches,
  organisations,
  permissionGrants,
  staffAuthChallenges,
  staffPasskeyCounters,
  teamChatMessages,
  teamChatReports,
  teams,
  tournaments,
  users,
} from '../../lib/db/schema';
import { AccessService } from '../access/access.service';
import type { Principal } from '../common/principal';
import { TurnkeyGateway } from '../auth/turnkey.gateway';
import { appConfig } from '../../lib/config';

const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const platform = { type: 'platform' } as const;

// Accept Turnkey's base64url COSE EC2 keys and legacy hexadecimal SEC1 keys.
export function coseKey(publicKey: string) {
  if (!/^(?:0[23][0-9a-f]{64}|04[0-9a-f]{128})$/i.test(publicKey)) {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(publicKey))
      throw new Error('Unsupported staff passkey');
    const map = isoCBOR.decodeFirst<Map<number, unknown>>(
      Buffer.from(publicKey, 'base64url'),
    );
    if (
      !(map instanceof Map) ||
      map.get(1) !== 2 ||
      map.get(3) !== -7 ||
      map.get(-1) !== 1
    )
      throw new Error('Unsupported staff passkey');
    const x = map.get(-2),
      y = map.get(-3);
    if (
      !(x instanceof Uint8Array) ||
      x.length !== 32 ||
      !(y instanceof Uint8Array) ||
      y.length !== 32
    )
      throw new Error('Invalid P-256 coordinates');
    publicKey = Buffer.concat([Buffer.from([4]), x, y]).toString('hex');
  }
  const point = ECDH.convertKey(
    Buffer.from(publicKey, 'hex'),
    'prime256v1',
    undefined,
    undefined,
    'uncompressed',
  ) as Buffer;
  return isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(point.subarray(1, 33))],
      [-3, new Uint8Array(point.subarray(33))],
    ]),
  );
}

@Injectable()
export class AdminService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly turnkey: TurnkeyGateway,
  ) {}

  private async context(actor: Principal, platformOnly = true) {
    if (platformOnly)
      await this.access.require(actor.userId, 'admin:access', platform);
    const [record] = await this.database.db
      .select({
        session: authSessions,
        name: users.displayName,
        identity: authIdentities,
      })
      .from(authSessions)
      .innerJoin(users, eq(users.id, authSessions.userId))
      .innerJoin(authIdentities, eq(authIdentities.id, authSessions.identityId))
      .where(
        and(
          eq(
            authSessions.id,
            actor.sessionId ?? '00000000-0000-0000-0000-000000000000',
          ),
          eq(authSessions.userId, actor.userId),
          sessionIsCurrent(authSessions.expiresAt),
          isNull(authSessions.revokedAt),
          isNull(users.disabledAt),
          isNull(users.anonymisedAt),
          isNull(authIdentities.revokedAt),
        ),
      );
    if (!record) throw new UnauthorizedException('Sign in to continue');
    return record;
  }

  async accessState(actor: Principal) {
    const record = await this.context(actor);
    return {
      user: { displayName: record.name },
      capabilities: await this.access.capabilities(actor.userId, platform),
      verified: Boolean(
        record.session.staffVerifiedUntil &&
        record.session.staffVerifiedUntil > new Date(),
      ),
      verifiedUntil: record.session.staffVerifiedUntil?.toISOString() ?? null,
      sessionExpiresAt: record.session.expiresAt?.toISOString() ?? null,
    };
  }

  async requireVerified(actor: Principal, capability = 'admin:access') {
    const record = await this.context(actor);
    await this.access.require(actor.userId, capability, platform);
    if (
      !record.session.staffVerifiedUntil ||
      record.session.staffVerifiedUntil <= new Date()
    )
      throw new ForbiddenException('Verify your passkey to open staff tools');
    return record;
  }

  private async authenticators(identity: typeof authIdentities.$inferSelect) {
    try {
      const user = await this.turnkey.user(
        identity.turnkeyOrganisationId,
        identity.turnkeyUserId,
      );
      const trusted = await this.database.db
        .select()
        .from(staffPasskeyCounters)
        .where(eq(staffPasskeyCounters.userId, identity.userId));
      const privileged = await this.database.db
        .select({ id: permissionGrants.id })
        .from(permissionGrants)
        .where(
          and(
            eq(permissionGrants.userId, identity.userId),
            isNull(permissionGrants.revokedAt),
          ),
        );
      const owners = await this.database.db.execute(
        sql`select 1 where exists(select 1 from organisations o where o.owner_id=${identity.userId}) or exists(select 1 from tournaments t where t.owner_id=${identity.userId})`,
      );
      return user.authenticators.filter(
        (a) =>
          a.credential.type === 'CREDENTIAL_TYPE_WEBAUTHN_AUTHENTICATOR' &&
          (!(trusted.length || privileged.length || owners.rows.length) ||
            trusted.some(
              (t) =>
                t.credentialId === a.credentialId &&
                t.publicKeyHash === digest(a.credential.publicKey),
            )) &&
          /^[A-Za-z0-9_-]+$/.test(a.credentialId),
      );
    } catch {
      throw new ServiceUnavailableException(
        'Passkey verification is temporarily unavailable',
      );
    }
  }

  async challenge(actor: Principal) {
    const { session, identity } = await this.context(actor, false);
    const authenticators = await this.authenticators(identity);
    if (!authenticators.length)
      throw new ForbiddenException(
        'Add a passkey in your account before opening staff tools',
      );
    const options = await generateAuthenticationOptions({
      rpID: this.turnkey.config.rpId,
      userVerification: 'required',
      timeout: 60_000,
      allowCredentials: authenticators.map((a) => ({ id: a.credentialId })),
    });
    const challenge = await this.database.db.transaction(async (tx) => {
      await tx
        .select({ id: authSessions.id })
        .from(authSessions)
        .where(eq(authSessions.id, session.id))
        .for('update');
      const recent = await tx
        .select({ total: count() })
        .from(staffAuthChallenges)
        .where(
          and(
            eq(staffAuthChallenges.sessionId, session.id),
            gt(staffAuthChallenges.createdAt, new Date(Date.now() - 60_000)),
          ),
        );
      if (recent[0].total >= 5)
        throw new ForbiddenException('Wait a minute before trying again');
      await tx
        .update(staffAuthChallenges)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(staffAuthChallenges.sessionId, session.id),
            isNull(staffAuthChallenges.usedAt),
          ),
        );
      return (
        await tx
          .insert(staffAuthChallenges)
          .values({
            sessionId: session.id,
            challenge: options.challenge,
            expiresAt: new Date(Date.now() + 60_000),
          })
          .returning()
      )[0];
    });
    return { challengeId: challenge.id, options };
  }

  async verify(
    actor: Principal,
    challengeId: string,
    response: AuthenticationResponseJSON,
    requestId: string,
  ) {
    const { session, identity } = await this.context(actor, false);
    const authenticators = await this.authenticators(identity);
    const credential = authenticators.find(
      (a) => a.credentialId === response.id,
    );
    if (!credential)
      throw new ForbiddenException('Passkey verification failed. Try again.');
    // Consume before verification; malformed/failed attempts cannot reuse a nonce.
    const [nonce] = await this.database.db
      .update(staffAuthChallenges)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(staffAuthChallenges.id, challengeId),
          eq(staffAuthChallenges.sessionId, session.id),
          gt(staffAuthChallenges.expiresAt, new Date()),
          isNull(staffAuthChallenges.usedAt),
        ),
      )
      .returning();
    if (!nonce)
      throw new ForbiddenException('Passkey verification expired. Try again.');
    return this.database.db.transaction(async (tx) => {
      // Serialise credential counters across different browser sessions.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, actor.userId))
        .for('update');
      const [previous] = await tx
        .select()
        .from(staffPasskeyCounters)
        .where(
          and(
            eq(staffPasskeyCounters.userId, actor.userId),
            eq(staffPasskeyCounters.credentialId, credential.credentialId),
          ),
        );
      // Recheck credential trust under the user lock: provisioning or recovery
      // may have changed the approved set after the provider lookup above.
      if (!previous) {
        const protectedAccount = await tx.execute(
          sql`select 1 where exists(select 1 from staff_passkey_counters c where c.user_id=${actor.userId}) or exists(select 1 from permission_grants p where p.user_id=${actor.userId} and p.revoked_at is null) or exists(select 1 from match_staff m where m.user_id=${actor.userId} and m.revoked_at is null) or exists(select 1 from organisations o where o.owner_id=${actor.userId}) or exists(select 1 from tournaments t where t.owner_id=${actor.userId})`,
        );
        if (protectedAccount.rows.length)
          throw new ForbiddenException(
            'This passkey requires staff recovery review',
          );
      }
      let newCounter: number;
      try {
        if (JSON.stringify(response).length > 24_000) throw new Error();
        const clientData = JSON.parse(
          Buffer.from(response.response.clientDataJSON, 'base64url').toString(),
        ) as { crossOrigin?: boolean };
        if (clientData.crossOrigin) throw new Error();
        if (
          previous &&
          previous.publicKeyHash !== digest(credential.credential.publicKey)
        )
          throw new Error();
        const result = await verifyAuthenticationResponse({
          response,
          expectedChallenge: nonce.challenge,
          expectedOrigin: appConfig().webOrigin,
          expectedRPID: this.turnkey.config.rpId,
          requireUserVerification: true,
          credential: {
            id: credential.credentialId,
            publicKey: coseKey(credential.credential.publicKey),
            counter: previous?.counter ?? 0,
          },
        });
        if (!result.verified) throw new Error();
        newCounter = result.authenticationInfo.newCounter;
      } catch {
        throw new ForbiddenException('Passkey verification failed. Try again.');
      }
      await tx
        .insert(staffPasskeyCounters)
        .values({
          userId: actor.userId,
          credentialId: credential.credentialId,
          publicKeyHash: digest(credential.credential.publicKey),
          counter: newCounter,
        })
        .onConflictDoUpdate({
          target: [
            staffPasskeyCounters.userId,
            staffPasskeyCounters.credentialId,
          ],
          set: { counter: newCounter },
        });
      const until = new Date(
        Math.min(
          Date.now() + 300_000,
          session.expiresAt?.getTime() ?? Infinity,
        ),
      );
      const [updated] = await tx
        .update(authSessions)
        .set({ staffVerifiedUntil: until })
        .where(
          and(
            eq(authSessions.id, session.id),
            isNull(authSessions.revokedAt),
            sessionIsCurrent(authSessions.expiresAt),
          ),
        )
        .returning({ id: authSessions.id });
      if (!updated) throw new UnauthorizedException('Sign in to continue');
      await tx.insert(auditEvents).values({
        actorId: actor.userId,
        actorKind: 'user',
        action: 'staff.passkey_verified',
        resourceType: 'auth_session',
        resourceId: session.id,
        requestId,
        reason:
          'Staff verified a registered passkey for five-minute workspace access',
      });
      return { verified: true, verifiedUntil: until.toISOString() };
    });
  }

  async overview(actor: Principal) {
    await this.requireVerified(actor);
    const totals = await Promise.all(
      [teams, tournaments, matches, organisations].map((table) =>
        this.database.db.select({ total: count() }).from(table),
      ),
    );
    return {
      counts: {
        teams: totals[0][0].total,
        tournaments: totals[1][0].total,
        matches: totals[2][0].total,
        organisations: totals[3][0].total,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async staff(actor: Principal, page: { limit: number; offset: number }) {
    await this.requireVerified(actor, 'staff:read');
    const items = await this.database.db
      .select({
        id: permissionGrants.id,
        userId: users.id,
        displayName: users.displayName,
        capability: permissionGrants.capability,
        platformScope: permissionGrants.platformScope,
        teamId: permissionGrants.teamId,
        tournamentId: permissionGrants.tournamentId,
        organisationId: permissionGrants.organisationId,
        createdAt: permissionGrants.createdAt,
      })
      .from(permissionGrants)
      .innerJoin(users, eq(users.id, permissionGrants.userId))
      .where(
        and(
          isNull(permissionGrants.revokedAt),
          isNull(users.disabledAt),
          isNull(users.anonymisedAt),
        ),
      )
      .orderBy(desc(permissionGrants.createdAt), permissionGrants.id)
      .limit(page.limit)
      .offset(page.offset);
    return { items, ...page };
  }

  async chatReports(actor: Principal, page: { limit: number; offset: number }) {
    await this.requireVerified(actor, 'audit:read');
    const items = await this.database.db
      .select({
        id: teamChatReports.id,
        team: teams.name,
        author: users.displayName,
        body: teamChatMessages.body,
        createdAt: teamChatReports.createdAt,
      })
      .from(teamChatReports)
      .innerJoin(
        teamChatMessages,
        eq(teamChatMessages.id, teamChatReports.messageId),
      )
      .innerJoin(teams, eq(teams.id, teamChatMessages.teamId))
      .innerJoin(users, eq(users.id, teamChatMessages.authorId))
      .orderBy(desc(teamChatReports.createdAt), desc(teamChatReports.id))
      .limit(page.limit)
      .offset(page.offset);
    return { items };
  }
  async activity(actor: Principal, page: { limit: number; offset: number }) {
    await this.requireVerified(actor, 'audit:read');
    // Exclude raw before/after payloads, secrets, emails and operational notes.
    const items = await this.database.db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        actorName: users.displayName,
        reason: sql<
          string | null
        >`case when ${auditEvents.action} in ('staff.permission_granted','staff.permission_revoked','staff.initial_administrator') then ${auditEvents.reason} else null end`,
        resourceType: auditEvents.resourceType,
        resourceId: auditEvents.resourceId,
        createdAt: auditEvents.createdAt,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorId))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(page.limit)
      .offset(page.offset);
    return { items, ...page };
  }
}
