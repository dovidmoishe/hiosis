import { persistentLocalSignIn, sessionIsCurrent } from './session-lifetime';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  createPublicKey,
  ECDH,
  randomBytes,
  randomUUID,
  verify,
} from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import {
  authChallenges,
  authIdentities,
  authRateLimits,
  authProvisioning,
  authSessionChallenges,
  authSessions,
  auditEvents,
  privilegedRecoveries,
  staffPasskeyCounters,
  users,
  walletAccounts,
  wallets,
} from '../../lib/db/schema';
import { TurnkeyGateway, type ClientSignature } from './turnkey.gateway';

export const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const rejected = () =>
  new UnauthorizedException(
    'This sign-in attempt has expired or is invalid. Start again.',
  );
type Transaction = Parameters<
  Parameters<DatabaseService['db']['transaction']>[0]
>[0];
type Claims = Awaited<ReturnType<TurnkeyGateway['sessionClaims']>>;

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly turnkey: TurnkeyGateway,
  ) {}

  config() {
    const { enabled, rpId, sessionSeconds, network } = this.turnkey.config;
    return { enabled, rpId, sessionSeconds, network };
  }

  async limit(key: string, maximum: number, windowSeconds: number) {
    const bucket = hash(key);
    const cutoff = new Date(Date.now() - windowSeconds * 1000);
    const [row] = await this.database.db
      .insert(authRateLimits)
      .values({ key: bucket, windowStartedAt: new Date(), count: 1 })
      .onConflictDoUpdate({
        target: authRateLimits.key,
        set: {
          count: sql`case when ${authRateLimits.windowStartedAt} <= ${cutoff} then 1 else ${authRateLimits.count} + 1 end`,
          windowStartedAt: sql`case when ${authRateLimits.windowStartedAt} <= ${cutoff} then now() else ${authRateLimits.windowStartedAt} end`,
        },
      })
      .returning();
    if (row.count > maximum)
      throw new HttpException(
        'Too many attempts. Please wait before trying again.',
        429,
      );
  }

  private requireEnabled() {
    if (!this.turnkey.config.enabled)
      throw new ServiceUnavailableException('Account access is not configured');
  }

  async start(
    email: string,
    publicKey: string,
    purpose: 'login' | 'recovery',
    ip: string,
  ) {
    this.requireEnabled();
    email = email.trim().toLowerCase();
    await this.limit(`otp-ip:${ip}`, 20, 180);
    await this.limit(`otp-email:${email}`, 3, 180);
    let response: Awaited<ReturnType<TurnkeyGateway['init']>>;
    try {
      response = await this.turnkey.init(email, hash(`email:${email}`));
    } catch {
      throw new ServiceUnavailableException(
        'Unable to send a sign-in code. Try again shortly.',
      );
    }
    const [challenge] = await this.database.db
      .insert(authChallenges)
      .values({
        email,
        publicKey,
        purpose,
        otpId: response.otpId,
        expiresAt: new Date(Date.now() + 300_000),
      })
      .returning();
    return {
      challengeId: challenge.id,
      otpEncryptionTargetBundle: response.otpEncryptionTargetBundle,
      expiresAt: challenge.expiresAt.toISOString(),
    };
  }

  async verifyCode(id: string, encryptedBundle: string) {
    // Commit attempt reservation before the provider call; failures never roll back the limit.
    const [challenge] = await this.database.db
      .update(authChallenges)
      .set({ attempts: sql`${authChallenges.attempts} + 1` })
      .where(
        and(
          eq(authChallenges.id, id),
          isNull(authChallenges.completedAt),
          isNull(authChallenges.verificationHash),
          gt(authChallenges.expiresAt, new Date()),
          sql`${authChallenges.attempts} < 3`,
        ),
      )
      .returning();
    if (!challenge) throw rejected();
    let token: string;
    try {
      token = (await this.turnkey.verify(challenge.otpId, encryptedBundle))
        .verificationToken;
    } catch {
      throw new BadRequestException(
        'The code could not be verified. Check it or request a new code.',
      );
    }
    const claims = await this.turnkey.verificationClaims(token);
    if (
      claims.contact.toLowerCase() !== challenge.email ||
      claims.public_key !== challenge.publicKey ||
      claims.organization_id !== this.turnkey.config.organisationId
    )
      throw rejected();
    const [reserved] = await this.database.db
      .update(authChallenges)
      .set({ verificationHash: hash(token) })
      .where(
        and(
          eq(authChallenges.id, id),
          isNull(authChallenges.verificationHash),
          isNull(authChallenges.completedAt),
        ),
      )
      .returning();
    if (!reserved) throw rejected();
    return {
      verificationToken: token,
      rootUser: {
        userName: 'Immortalz player',
        userEmail: challenge.email,
        apiKeys: [],
        authenticators: [],
        oauthProviders: [],
      },
    };
  }

  async finish(
    id: string,
    token: string,
    loginSignature: ClientSignature,
    signupSignature: ClientSignature,
  ) {
    const verification = await this.turnkey.verificationClaims(token);
    const [initial] = await this.database.db
      .select()
      .from(authChallenges)
      .where(eq(authChallenges.id, id));
    if (
      !initial ||
      initial.completedAt ||
      initial.expiresAt <= new Date() ||
      initial.verificationHash !== hash(token) ||
      initial.publicKey !== verification.public_key ||
      initial.email !== verification.contact.toLowerCase() ||
      verification.organization_id !== this.turnkey.config.organisationId ||
      loginSignature.publicKey !== initial.publicKey ||
      signupSignature.publicKey !== initial.publicKey
    )
      throw rejected();
    // Reserve/reconcile remote creation before opening a local transaction. This
    // avoids a pool deadlock from independently committing a marker inside a tx.
    const organisationId = await this.resolveOrganisation(
      initial,
      token,
      signupSignature,
    );
    const result = await this.database.db.transaction(async (tx) => {
      const [challenge] = await tx
        .select()
        .from(authChallenges)
        .where(eq(authChallenges.id, id))
        .for('update');
      if (
        !challenge ||
        challenge.completedAt ||
        challenge.expiresAt <= new Date() ||
        challenge.verificationHash !== hash(token) ||
        challenge.publicKey !== verification.public_key ||
        challenge.email !== verification.contact.toLowerCase() ||
        verification.organization_id !== this.turnkey.config.organisationId ||
        loginSignature.publicKey !== challenge.publicKey ||
        signupSignature.publicKey !== challenge.publicKey
      )
        throw rejected();
      // Serialise account creation across OTP attempts/replicas for this verified contact.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`signup:${challenge.email}`}))`,
      );
      if (challenge.purpose === 'recovery') {
        const privileged = await tx
          .select({
            userId: authIdentities.userId,
            identityId: authIdentities.id,
          })
          .from(authIdentities)
          .where(
            and(
              eq(authIdentities.turnkeyOrganisationId, organisationId),
              isNull(authIdentities.revokedAt),
              sql`(exists(select 1 from permission_grants p where p.user_id=${authIdentities.userId} and p.revoked_at is null ) or exists(select 1 from match_staff m where m.user_id=${authIdentities.userId} and m.revoked_at is null) or exists(select 1 from staff_passkey_counters c where c.user_id=${authIdentities.userId}) or exists(select 1 from organisations o where o.owner_id=${authIdentities.userId}) or exists(select 1 from tournaments t where t.owner_id=${authIdentities.userId}))`,
            ),
          )
          .limit(1);
        if (privileged.length) {
          const target = privileged[0];
          // Serialise reviewer revocation against approval consumption.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('hiosis:staff-management'))`,
          );
          await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.id, target.userId))
            .for('update');
          if (
            !this.validProof(
              challenge.publicKey,
              loginSignature.message,
              loginSignature.signature,
              loginSignature.signature.length === 128 ? 'ieee-p1363' : 'der',
            )
          )
            throw rejected();
          const [review] = await tx
            .select()
            .from(privilegedRecoveries)
            .where(
              and(
                eq(privilegedRecoveries.userId, target.userId),
                eq(privilegedRecoveries.identityId, target.identityId),
                eq(
                  privilegedRecoveries.publicKeyHash,
                  hash(challenge.publicKey),
                ),
                eq(privilegedRecoveries.state, 'approved'),
                gt(privilegedRecoveries.expiresAt, new Date()),
                isNull(privilegedRecoveries.consumedAt),
              ),
            )
            .for('update');
          let valid = false;
          if (review) {
            const approvals = await tx.execute(
              sql`select distinct a.reviewer_id from recovery_approvals a join users u on u.id=a.reviewer_id where a.recovery_id=${review.id} and a.decision='approve' and u.id<>${target.userId} and u.disabled_at is null and u.anonymised_at is null and exists(select 1 from auth_identities i where i.user_id=u.id and i.revoked_at is null) and exists(select 1 from permission_grants p where p.user_id=u.id and p.platform_scope and p.capability='staff:manage' and p.revoked_at is null) and exists(select 1 from permission_grants p where p.user_id=u.id and p.platform_scope and p.capability='admin:access' and p.revoked_at is null)`,
            );
            valid = approvals.rows.length >= 2;
          }
          if (!valid) {
            let [pending] = await tx
              .select()
              .from(privilegedRecoveries)
              .where(and(eq(privilegedRecoveries.challengeId, challenge.id)))
              .for('update');
            if (!pending) {
              const identityRow = (
                await tx
                  .select()
                  .from(authIdentities)
                  .where(eq(authIdentities.id, target.identityId))
              )[0];
              const registry = await this.turnkey.user(
                organisationId,
                identityRow.turnkeyUserId,
              );
              const approvedCredentials = registry.authenticators
                .filter(
                  (a) =>
                    a.credential.type ===
                    'CREDENTIAL_TYPE_WEBAUTHN_AUTHENTICATOR',
                )
                .map((a) => ({
                  id: a.credentialId,
                  publicKeyHash: hash(a.credential.publicKey),
                }));
              [pending] = await tx
                .insert(privilegedRecoveries)
                .values({
                  userId: target.userId,
                  identityId: target.identityId,
                  publicKeyHash: hash(challenge.publicKey),
                  approvedCredentials,
                  challengeId: challenge.id,
                  expiresAt: new Date(Date.now() + 86400000),
                })
                .returning();
              await this.audit(
                tx,
                target.userId,
                'auth.recovery_review_requested',
                'Verified email recovery requires two independent staff approvals',
              );
            }
            return {
              reviewRequired: true as const,
              recoveryRequestId: pending.id,
            };
          }
          await tx
            .delete(staffPasskeyCounters)
            .where(eq(staffPasskeyCounters.userId, target.userId));
          for (const credential of review.approvedCredentials)
            await tx.insert(staffPasskeyCounters).values({
              userId: target.userId,
              credentialId: credential.id,
              publicKeyHash: credential.publicKeyHash,
              counter: 0,
            });
          await tx
            .update(privilegedRecoveries)
            .set({ state: 'consumed', consumedAt: new Date() })
            .where(eq(privilegedRecoveries.id, review.id));
        }
      }
      const { session } = await this.turnkey.login(
        organisationId,
        token,
        challenge.publicKey,
        loginSignature,
        challenge.purpose === 'recovery',
      );
      const claims = await this.turnkey.sessionClaims(session);
      if (
        claims.organisationId !== organisationId ||
        claims.publicKey !== challenge.publicKey
      )
        throw rejected();
      const providerUser = await this.turnkey.user(
        organisationId,
        claims.userId,
      );
      if (providerUser.userEmail?.toLowerCase() !== challenge.email)
        throw rejected();
      let [identity] = await tx
        .select()
        .from(authIdentities)
        .where(
          and(
            eq(authIdentities.turnkeyOrganisationId, organisationId),
            eq(authIdentities.turnkeyUserId, claims.userId),
          ),
        );
      if (!identity) {
        const [existing] = await tx
          .select({ id: users.id })
          .from(users)
          .where(sql`lower(${users.email}) = ${challenge.email}`);
        // Never merge histories by matching an untrusted/changed email address.
        if (existing)
          throw new ConflictException(
            'An existing account requires identity review',
          );
        const [user] = await tx
          .insert(users)
          .values({
            displayName: 'Immortalz player',
            email: challenge.email,
            emailVerifiedAt: new Date(),
          })
          .returning();
        [identity] = await tx
          .insert(authIdentities)
          .values({
            userId: user.id,
            turnkeyOrganisationId: organisationId,
            turnkeyUserId: claims.userId,
          })
          .returning();
        await tx
          .insert(wallets)
          .values({
            userId: user.id,
            turnkeyOrganisationId: organisationId,
            provisioningKey: `identity:${organisationId}`,
          })
          .onConflictDoNothing();
      }
      if (identity.revokedAt) throw rejected();
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, identity.userId));
      if (user.disabledAt || user.anonymisedAt) throw rejected();
      if (challenge.purpose === 'recovery') {
        await tx
          .update(authSessions)
          .set({ revokedAt: new Date() })
          .where(eq(authSessions.userId, identity.userId));
        await this.audit(
          tx,
          identity.userId,
          'auth.account_recovered',
          'Verified email recovery; previous application sessions revoked',
        );
      }
      const issued = await this.issue(tx, identity, session, claims);
      await tx
        .update(authChallenges)
        .set({ completedAt: new Date() })
        .where(eq(authChallenges.id, id));
      return { ...issued, providerSession: session };
    });
    // Wallet reads failing must not lose a successfully established account/session.
    if ('reviewRequired' in result) return result;
    await this.reconcileWallet(result.userId).catch(() => undefined);
    return result;
  }

  private async resolveOrganisation(
    challenge: typeof authChallenges.$inferSelect,
    token: string,
    signupSignature: ClientSignature,
  ) {
    let organisationId: string;
    const matches = await this.turnkey.organisations(challenge.email);
    if (matches.length > 1)
      throw new ConflictException('Multiple accounts require support review');
    if (matches.length === 1) organisationId = matches[0];
    else {
      if (challenge.purpose === 'recovery') throw rejected();
      // A deterministic name reconciles an ambiguous creation timeout before any retry.
      const name = `immortalz-${hash(`${this.turnkey.config.organisationId}:${challenge.email}`).slice(0, 40)}`;
      const pending = await this.turnkey.namedOrganisations(name);
      if (pending.length > 1)
        throw new ConflictException(
          'Account provisioning requires support review',
        );
      if (pending.length === 1) organisationId = pending[0];
      else {
        const contactHash = hash(
          `${this.turnkey.config.organisationId}:${challenge.email}`,
        );
        // Intentionally commit separately: a SQL rollback must not erase the
        // fact that a remote create may already have executed.
        const [attempt] = await this.database.db
          .insert(authProvisioning)
          .values({ contactHash })
          .onConflictDoNothing()
          .returning();
        if (!attempt) {
          const [prior] = await this.database.db
            .select()
            .from(authProvisioning)
            .where(eq(authProvisioning.contactHash, contactHash));
          if (!prior.organisationId)
            throw new ConflictException(
              'Account provisioning is awaiting confirmation. Try again later or contact support.',
            );
          organisationId = prior.organisationId;
        } else {
          try {
            organisationId = (
              await this.turnkey.create(
                challenge.email,
                name,
                token,
                signupSignature,
              )
            ).subOrganizationId;
            await this.database.db
              .update(authProvisioning)
              .set({ organisationId })
              .where(eq(authProvisioning.contactHash, contactHash));
          } catch (error) {
            const code =
              error instanceof Error &&
              error.name === 'TurnkeyRequestError' &&
              'code' in error &&
              typeof error.code === 'number'
                ? error.code
                : undefined;
            Logger.warn(
              `Account provisioning failed (provider code ${code ?? 'unknown'})`,
              'Auth',
            );
            // A provider validation rejection precedes creation. Preserve the
            // reservation on ambiguous transport, activity or database failures.
            if (code === 3) {
              await this.database.db
                .delete(authProvisioning)
                .where(
                  and(
                    eq(authProvisioning.contactHash, contactHash),
                    isNull(authProvisioning.organisationId),
                  ),
                );
              throw new BadRequestException(
                'Account setup was declined. Refresh the page and request a new code.',
              );
            }
            throw new ServiceUnavailableException(
              'Account provisioning is awaiting confirmation. Try again later or contact support.',
            );
          }
        }
      }
    }
    return organisationId;
  }

  async challenge(publicKey: string, ip: string) {
    this.requireEnabled();
    await this.limit(`session-ip:${ip}`, 30, 180);
    const [challenge] = await this.database.db
      .insert(authSessionChallenges)
      .values({ publicKey, expiresAt: new Date(Date.now() + 60_000) })
      .returning();
    return {
      challengeId: challenge.id,
      message: `immortalz:session:${challenge.id}`,
    };
  }

  async exchange(token: string, challengeId: string, signature: string) {
    const claims = await this.turnkey.sessionClaims(token);
    if (
      !this.validProof(
        claims.publicKey,
        `immortalz:session:${challengeId}`,
        signature,
      )
    )
      throw rejected();
    // Only identities first established through the verified onboarding flow can exchange sessions.
    const [identity] = await this.database.db
      .select()
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.turnkeyOrganisationId, claims.organisationId),
          eq(authIdentities.turnkeyUserId, claims.userId),
          isNull(authIdentities.revokedAt),
        ),
      );
    if (!identity) throw rejected();
    const providerUser = await this.turnkey.user(
      claims.organisationId,
      claims.userId,
    );
    if (
      !providerUser.apiKeys.some(
        (k) => k.credential.publicKey === claims.publicKey,
      )
    )
      throw rejected();
    return this.database.db.transaction(async (tx) => {
      const [nonce] = await tx
        .update(authSessionChallenges)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(authSessionChallenges.id, challengeId),
            eq(authSessionChallenges.publicKey, claims.publicKey),
            gt(authSessionChallenges.expiresAt, new Date()),
            isNull(authSessionChallenges.usedAt),
          ),
        )
        .returning();
      if (!nonce) throw rejected();
      return this.issue(tx, identity, token, claims);
    });
  }

  private validProof(
    publicKey: string,
    message: string,
    signature: string,
    dsaEncoding: 'der' | 'ieee-p1363' = 'der',
  ) {
    try {
      const point = ECDH.convertKey(
        Buffer.from(publicKey, 'hex'),
        'prime256v1',
        undefined,
        undefined,
        'uncompressed',
      );
      const key = createPublicKey({
        key: Buffer.concat([
          Buffer.from(
            '3059301306072a8648ce3d020106082a8648ce3d030107034200',
            'hex',
          ),
          point as Buffer,
        ]),
        format: 'der',
        type: 'spki',
      });
      return verify(
        'sha256',
        Buffer.from(message),
        { key, dsaEncoding },
        Buffer.from(signature, 'hex'),
      );
    } catch {
      return false;
    }
  }

  async resolvePasskey(credentialId: string, ip: string) {
    this.requireEnabled();
    await this.limit(`passkey-ip:${ip}`, 20, 180);
    const ids = await this.turnkey.passkeyOrganisations(credentialId);
    if (ids.length !== 1) throw rejected();
    const [identity] = await this.database.db
      .select({ id: authIdentities.id })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.turnkeyOrganisationId, ids[0]),
          isNull(authIdentities.revokedAt),
        ),
      );
    if (!identity) throw rejected();
    return { organisationId: ids[0] };
  }

  private async issue(
    tx: Transaction,
    identity: typeof authIdentities.$inferSelect,
    providerToken: string,
    claims: Claims,
  ) {
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, identity.userId))
      .for('update');
    if (!user || user.disabledAt || user.anonymisedAt || identity.revokedAt)
      throw rejected();
    const token = randomBytes(32).toString('base64url');
    const [created] = await tx
      .insert(authSessions)
      .values({
        userId: identity.userId,
        identityId: identity.id,
        publicKey: claims.publicKey,
        tokenHash: hash(token),
        providerSessionHash: hash(providerToken),
        expiresAt: persistentLocalSignIn() ? null : claims.expiresAt,
      })
      .onConflictDoNothing({ target: authSessions.providerSessionHash })
      .returning();
    if (!created) throw rejected();
    await this.audit(
      tx,
      user.id,
      'auth.session_started',
      'Verified Turnkey session exchanged for application access',
    );
    return {
      token,
      expiresAt: created.expiresAt?.toISOString() ?? null,
      userId: user.id,
    };
  }

  async authenticate(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw rejected();
    const [record] = await this.database.db
      .select({ session: authSessions, identity: authIdentities, user: users })
      .from(authSessions)
      .innerJoin(authIdentities, eq(authIdentities.id, authSessions.identityId))
      .innerJoin(users, eq(users.id, authSessions.userId))
      .where(
        and(
          eq(authSessions.tokenHash, hash(token)),
          isNull(authSessions.revokedAt),
          sessionIsCurrent(authSessions.expiresAt),
          isNull(authIdentities.revokedAt),
          isNull(users.disabledAt),
          isNull(users.anonymisedAt),
        ),
      );
    if (!record) throw rejected();
    return record;
  }

  async me(token: string) {
    const { session, identity, user } = await this.authenticate(token);
    const [wallet] = await this.database.db
      .select()
      .from(wallets)
      .where(
        and(
          eq(wallets.userId, user.id),
          eq(wallets.purpose, 'embedded_identity'),
        ),
      );
    const accounts = wallet
      ? await this.database.db
          .select({
            id: walletAccounts.id,
            address: walletAccounts.address,
            network: walletAccounts.chainReference,
          })
          .from(walletAccounts)
          .where(
            and(
              eq(walletAccounts.walletId, wallet.id),
              eq(walletAccounts.chainNamespace, 'solana'),
            ),
          )
      : [];
    const provider = await this.turnkey.user(
      identity.turnkeyOrganisationId,
      identity.turnkeyUserId,
    );
    return {
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        emailVerified: Boolean(user.emailVerifiedAt),
        profileComplete: Boolean(user.profileCompletedAt),
      },
      session: {
        expiresAt: session.expiresAt?.toISOString() ?? null,
        publicKey: session.publicKey,
      },
      identity: {
        organisationId: identity.turnkeyOrganisationId,
        userId: identity.turnkeyUserId,
      },
      wallet: {
        state: wallet?.state ?? 'pending',
        error: wallet?.lastErrorCode ?? null,
        accounts,
      },
      passkeys: provider.authenticators.map((a) => ({
        id: a.authenticatorId,
        name: a.authenticatorName,
      })),
      network: this.turnkey.config.network,
    };
  }

  async profile(token: string, displayName: string) {
    const { user } = await this.authenticate(token);
    const cleaned = displayName.trim().replace(/\s+/g, ' ');
    if (
      cleaned.length < 2 ||
      cleaned.length > 40 ||
      /[\p{Cc}\p{Cf}]/u.test(cleaned)
    )
      throw new BadRequestException(
        'Use a display name between 2 and 40 characters',
      );
    await this.database.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          displayName: cleaned,
          profileCompletedAt: new Date(),
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, user.id));
      await this.audit(
        tx,
        user.id,
        'auth.profile_updated',
        'Player completed account display name',
      );
    });
    return { saved: true };
  }

  async logout(token: string, all = false) {
    const { session, user } = await this.authenticate(token);
    await this.database.db.transaction(async (tx) => {
      await tx
        .update(authSessions)
        .set({ revokedAt: new Date() })
        .where(
          all
            ? eq(authSessions.userId, user.id)
            : eq(authSessions.id, session.id),
        );
      await this.audit(
        tx,
        user.id,
        all ? 'auth.sessions_revoked' : 'auth.session_ended',
        all ? 'Player revoked all application sessions' : 'Player signed out',
      );
    });
    return { signedOut: true };
  }

  async reconcileWallet(userId: string) {
    await this.limit(`wallet:${userId}`, 10, 180);
    const [wallet] = await this.database.db
      .select()
      .from(wallets)
      .where(
        and(
          eq(wallets.userId, userId),
          eq(wallets.purpose, 'embedded_identity'),
        ),
      );
    if (!wallet)
      throw new ConflictException(
        'Wallet provisioning requires support review',
      );
    if (wallet.state === 'disabled')
      throw new ForbiddenException('Wallet access is disabled');
    let observed: Awaited<ReturnType<TurnkeyGateway['identityWallet']>>;
    try {
      observed = await this.turnkey.identityWallet(
        wallet.turnkeyOrganisationId,
      );
    } catch {
      await this.database.db
        .update(wallets)
        .set({ lastErrorCode: 'PROVIDER_UNAVAILABLE' })
        .where(eq(wallets.id, wallet.id));
      throw new ServiceUnavailableException(
        'Wallet status could not be refreshed. Try again.',
      );
    }
    if (!observed) {
      await this.database.db
        .update(wallets)
        .set({ state: 'failed', lastErrorCode: 'WALLET_REVIEW_REQUIRED' })
        .where(eq(wallets.id, wallet.id));
      return { state: 'failed' };
    }
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(observed.address))
      throw new ConflictException('Wallet address requires support review');
    await this.database.db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.id, wallet.id))
        .for('update');
      if (locked.state === 'disabled')
        throw new ForbiddenException('Wallet access is disabled');
      if (
        locked.turnkeyWalletId &&
        locked.turnkeyWalletId !== observed.walletId
      )
        throw new ConflictException(
          'Wallet identity has changed and requires support review',
        );
      await tx
        .insert(walletAccounts)
        .values({
          walletId: wallet.id,
          chainNamespace: 'solana',
          chainReference: this.turnkey.config.network,
          address: observed.address,
          derivationPath: observed.path,
        })
        .onConflictDoNothing();
      await tx
        .update(wallets)
        .set({
          turnkeyWalletId: observed.walletId,
          state: 'ready',
          lastErrorCode: null,
        })
        .where(eq(wallets.id, wallet.id));
    });
    return { state: 'ready' };
  }

  private async audit(
    tx: Transaction,
    userId: string,
    action: string,
    reason: string,
  ) {
    await tx.insert(auditEvents).values({
      actorId: userId,
      actorKind: 'user',
      action,
      resourceType: 'user',
      resourceId: userId,
      requestId: randomUUID(),
      reason,
    });
  }
}
