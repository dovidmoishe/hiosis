import { sessionIsCurrent } from '../auth/session-lifetime';
import { publicEventVisible } from '../public/visibility';
import { TrackSource } from 'livekit-server-sdk';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, desc, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { GovernanceService } from '../admin/governance.service';
import { AccessService } from '../access/access.service';
import { WorkService } from '../infrastructure/work.service';
import { STAFF_LOCK } from '../admin/staff.service';
import { type EligibilityTx as Tx } from '../eligibility/eligibility.service';
import type { Principal } from '../common/principal';
import { LivekitGateway, broadcastConfig } from './livekit.gateway';
const active = sql`${s.streamSessions.state} in ('ready','live','interrupted')`;
@Injectable()
export class BroadcastService {
  constructor(
    private readonly database: DatabaseService,
    private readonly governance: GovernanceService,
    private readonly access: AccessService,
    private readonly work: WorkService,
    private readonly provider: LivekitGateway,
  ) {}
  private reason(v: string) {
    if (v.trim().length < 8 || v.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return v.trim();
  }
  private async log(
    tx: Tx,
    actor: Principal | null,
    session: typeof s.streamSessions.$inferSelect,
    action: string,
    reason: string,
    data: Record<string, unknown> = {},
  ) {
    await tx.insert(s.auditEvents).values({
      actorId: actor?.userId,
      actorKind: actor ? 'user' : 'system',
      resourceType: 'stream',
      resourceId: session.id,
      action: `broadcast.${action}`,
      reason,
      requestId: randomUUID(),
      after: data,
    });
  }
  private async visible(tx: Tx, matchId: string) {
    const rows = await tx.execute<{ id: string; tournamentId: string }>(
      sql`select m.id,m.tournament_id as "tournamentId" from matches m join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where m.id=${matchId} and t.published_at is not null and t.state not in ('draft','cancelled','archived') and g.published_at is not null and g.archived_at is null and m.state<>'cancelled' and (t.organisation_id is null or o.approved_at is not null and o.suspended_at is null and exists(select 1 from organisation_games og where og.organisation_id=o.id and og.game_id=t.game_id and og.revoked_at is null))`,
    );
    if (!rows.rows.length)
      throw new NotFoundException('Broadcast not available');
    return rows.rows[0];
  }
  private async authority(
    a: Principal,
    session: typeof s.streamSessions.$inferSelect,
    tx: Tx,
    manager = false,
  ) {
    if (manager) {
      await this.access.resource(
        a,
        'tournament:manage',
        {
          type: 'tournament',
          id: (await this.visible(tx, session.matchId)).tournamentId,
        },
        tx,
      );
      return;
    }
    if (session.broadcasterId !== a.userId)
      throw new ForbiddenException(
        'Only the assigned session broadcaster may publish',
      );
    await this.governance.matchPermission(a, session.matchId, 'broadcast', tx);
    await this.visible(tx, session.matchId);
  }
  private async finish(
    tx: Tx,
    session: typeof s.streamSessions.$inferSelect,
    state: 'ended' | 'cancelled' | 'unavailable',
    actor: Principal | null,
    reason: string,
  ) {
    const now = new Date();
    await tx
      .update(s.streamSessions)
      .set({
        state,
        startedAt: session.startedAt ?? now,
        endedAt: now,
        version: session.version + 1,
      })
      .where(eq(s.streamSessions.id, session.id));
    await this.work.enqueue(
      tx,
      'broadcast.stop',
      `broadcast-stop:${session.id}`,
      { sessionId: session.id, room: session.providerSessionId! },
    );
    // A final sweep follows the last possible 30-second join token. It closes
    // a room recreated by an already-issued token after the immediate shutdown.
    await tx
      .insert(s.backgroundJobs)
      .values({
        type: 'broadcast.stop',
        dedupeKey: `broadcast-sweep:${session.id}`,
        payload: { sessionId: session.id, room: session.providerSessionId! },
        runAfter: new Date(Date.now() + 35000),
      })
      .onConflictDoNothing({ target: s.backgroundJobs.dedupeKey });
    await this.log(tx, actor, session, state, reason);
  }
  async begin(a: Principal, i: { matchId: string; reason: string }) {
    broadcastConfig();
    if (Number(process.env.LIVEKIT_BROADCAST_DELAY_SECONDS ?? 0) !== 0)
      throw new ConflictException(
        'Enforced delay is not supported by the launch capture pipeline',
      );
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.governance.matchPermission(a, i.matchId, 'broadcast', tx);
      await this.visible(tx, i.matchId);
      // The passkey check gates the start; the stream then lives as long as the
      // sign-in session and the broadcast assignment stay valid.
      const verified = await tx.execute(
        sql`select 1 from auth_sessions where id=${a.sessionId ?? null} and user_id=${a.userId} and staff_verified_until>clock_timestamp()`,
      );
      if (!verified.rows.length)
        throw new ForbiddenException(
          'Confirm your staff passkey before starting a broadcast',
        );
      const [match] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.id, i.matchId));
      if (['completed', 'cancelled'].includes(match.state))
        throw new ConflictException(
          'Only an active match can start a new broadcast',
        );
      const existing = await tx
        .select()
        .from(s.streamSessions)
        .where(and(eq(s.streamSessions.matchId, i.matchId), active));
      if (existing.length)
        throw new ConflictException(
          'End or revoke the existing stream before replacing it',
        );
      const count = (
        await tx.execute<{ n: string }>(
          sql`select count(*) as n from stream_sessions where state in ('ready','live','interrupted')`,
        )
      ).rows[0];
      if (Number(count.n) >= 2)
        throw new ConflictException('Both live production slots are in use');
      const id = randomUUID();
      const [session] = await tx
        .insert(s.streamSessions)
        .values({
          id,
          matchId: i.matchId,
          broadcasterId: a.userId,
          provider: 'livekit',
          providerSessionId: `hiosis-${i.matchId}-${id}`,
          delaySeconds: 0,
          lastHeartbeatAt: new Date(),
        })
        .returning();
      await this.log(tx, a, session, 'created', this.reason(i.reason), {
        authSessionId: a.sessionId!,
        recording: false,
        delaySeconds: 0,
      });
      return {
        sessionId: session.id,
        state: session.state,
        version: session.version,
      };
    });
  }
  // Provider calls run outside the staff lock; a stop sweep follows any finish.
  async credentials(a: Principal, id: string) {
    const current = () =>
      this.database.db.transaction(async (tx) => {
        await tx.execute(STAFF_LOCK);
        const [session] = await tx
          .select()
          .from(s.streamSessions)
          .where(and(eq(s.streamSessions.id, id), active));
        if (!session)
          throw new ConflictException('Publishing session is no longer active');
        await this.authority(a, session, tx);
        return session.providerSessionId!;
      });
    await this.provider.prepare(await current());
    const room = await current();
    return { ...(await this.provider.token(room, true)), sessionId: id };
  }
  async status(matchId: string) {
    return this.database.db.transaction(async (tx) => {
      const [context] = (
        await tx.execute<{
          matchState: string;
          eventState: string;
          archived: boolean;
          suspended: boolean;
        }>(
          sql`select m.state as "matchState",t.state as "eventState",(g.archived_at is not null or g.published_at is null) as archived,(o.suspended_at is not null or o.id is not null and (o.approved_at is null or not exists(select 1 from organisation_games og where og.organisation_id=o.id and og.game_id=t.game_id and og.revoked_at is null))) as suspended from matches m join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where m.id=${matchId} and ${publicEventVisible}`,
        )
      ).rows;
      if (!context) throw new NotFoundException('Broadcast not available');
      if (
        context.matchState === 'cancelled' ||
        context.eventState === 'cancelled'
      )
        return {
          configured: this.provider.configured(),
          sessionId: null,
          state: 'cancelled',
          version: null,
          recording: false,
          delaySeconds: 0,
        };
      if (
        context.eventState === 'archived' ||
        context.archived ||
        context.suspended
      )
        return {
          configured: this.provider.configured(),
          sessionId: null,
          state: 'unavailable',
          version: null,
          recording: false,
          delaySeconds: 0,
        };
      const [session] = await tx
        .select()
        .from(s.streamSessions)
        .where(eq(s.streamSessions.matchId, matchId))
        .orderBy(desc(s.streamSessions.createdAt), desc(s.streamSessions.id))
        .limit(1);
      return {
        configured: this.provider.configured(),
        sessionId: session?.id ?? null,
        state:
          session &&
          ['ready', 'live', 'interrupted'].includes(session.state) &&
          (!this.provider.configured() ||
            !(await this.leaseValid(tx, session)) ||
            Date.now() - +(session.lastHeartbeatAt ?? session.createdAt) >
              60000)
            ? 'unavailable'
            : (session?.state ?? 'unavailable'),
        version: session?.version ?? null,
        recording: false,
        delaySeconds: 0,
      };
    });
  }
  async playback(matchId: string) {
    return this.database.db.transaction(async (tx) => {
      await this.visible(tx, matchId);
      const [session] = await tx
        .select()
        .from(s.streamSessions)
        .where(
          and(
            eq(s.streamSessions.matchId, matchId),
            eq(s.streamSessions.state, 'live'),
          ),
        );
      if (!session) throw new ConflictException('This match has no live feed');
      if (
        !(await this.leaseValid(tx, session)) ||
        Date.now() - +(session.lastHeartbeatAt ?? session.createdAt) > 60000
      )
        throw new ConflictException(
          'Broadcast authorisation expired; waiting for staff review',
        );
      return {
        ...(await this.provider.token(session.providerSessionId!, false)),
        sessionId: session.id,
      };
    });
  }
  async command(
    a: Principal,
    i: {
      sessionId: string;
      version: number;
      action: 'live' | 'heartbeat' | 'interrupted' | 'end' | 'takedown';
      reason: string;
    },
  ) {
    const load = async (tx: Tx) => {
      await tx.execute(STAFF_LOCK);
      const [session] = await tx
        .select()
        .from(s.streamSessions)
        .where(eq(s.streamSessions.id, i.sessionId));
      if (!session) throw new NotFoundException('Stream not found');
      await this.authority(a, session, tx, i.action === 'takedown');
      if (!['ready', 'live', 'interrupted'].includes(session.state))
        throw new ConflictException('Stream has ended');
      if (session.version !== i.version)
        throw new ConflictException('Stream changed; refresh its status');
      return session;
    };
    // The provider check runs between transactions; the version check below rejects any change made meanwhile.
    if (i.action === 'live') {
      const { providerSessionId } = await this.database.db.transaction(load);
      if (!(await this.provider.publisherReady(providerSessionId!)))
        throw new ConflictException(
          'A server-observed screen track is required before publishing live',
        );
    }
    return this.database.db.transaction(async (tx) => {
      const session = await load(tx);
      if (i.action === 'end' || i.action === 'takedown') {
        await this.finish(
          tx,
          session,
          i.action === 'end' ? 'ended' : 'cancelled',
          a,
          this.reason(i.reason),
        );
        return {
          state: i.action === 'end' ? 'ended' : 'cancelled',
          version: session.version + 1,
        };
      }
      const now = new Date();
      if (i.action === 'heartbeat') {
        await tx
          .update(s.streamSessions)
          .set({ lastHeartbeatAt: now })
          .where(eq(s.streamSessions.id, session.id));
        return { state: session.state, version: session.version };
      }
      const state = i.action === 'live' ? 'live' : 'interrupted';
      await tx
        .update(s.streamSessions)
        .set({
          state,
          startedAt: session.startedAt ?? now,
          lastHeartbeatAt: now,
          version: session.version + 1,
        })
        .where(eq(s.streamSessions.id, session.id));
      await this.log(tx, a, session, state, this.reason(i.reason));
      return { state, version: session.version + 1 };
    });
  }
  async webhook(body: Buffer, authorization?: string) {
    if (!Buffer.isBuffer(body) || body.length > 65536)
      throw new BadRequestException('Raw webhook body required');
    let event: Awaited<ReturnType<LivekitGateway['receive']>>;
    try {
      event = await this.provider.receive(body.toString('utf8'), authorization);
    } catch {
      throw new UnauthorizedException('Webhook signature is invalid');
    }
    if (!event.room?.name || !event.id) return { accepted: true };
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [session] = await tx
        .select()
        .from(s.streamSessions)
        .where(eq(s.streamSessions.providerSessionId, event.room!.name));
      if (!session) return { accepted: true };
      const duplicate = await tx.execute(
        sql`select 1 from audit_events where resource_type='stream' and resource_id=${session.id} and action='broadcast.webhook' and "after"->>'eventId'=${event.id} limit 1`,
      );
      if (duplicate.rows.length) return { accepted: true };
      const last = await tx.execute<{ n: string | null }>(
        sql`select max(("after"->>'providerCreatedAt')::bigint) as n from audit_events where resource_type='stream' and resource_id=${session.id} and action='broadcast.webhook'`,
      );
      const stale = Number(event.createdAt) < Number(last.rows[0].n ?? 0);
      await this.log(tx, null, session, 'webhook', 'Verified provider event', {
        eventId: event.id,
        providerCreatedAt: Number(event.createdAt),
        event: event.event,
        stale,
      });
      if (stale || !['ready', 'live', 'interrupted'].includes(session.state))
        return { accepted: true };
      if (event.event === 'room_finished')
        await this.finish(tx, session, 'ended', null, 'Provider room ended');
      else if (
        [
          'participant_left',
          'participant_connection_aborted',
          'track_unpublished',
        ].includes(event.event) &&
        event.participant?.identity === 'publisher' &&
        (event.event !== 'track_unpublished' ||
          event.track?.source === TrackSource.SCREEN_SHARE)
      ) {
        await tx
          .update(s.streamSessions)
          .set({ state: 'interrupted', version: session.version + 1 })
          .where(eq(s.streamSessions.id, session.id));
      }
      return { accepted: true };
    });
  }
  private async leaseValid(
    tx: Tx,
    session: typeof s.streamSessions.$inferSelect,
  ) {
    const [issued] = await tx
      .select()
      .from(s.auditEvents)
      .where(
        and(
          eq(s.auditEvents.resourceType, 'stream'),
          eq(s.auditEvents.resourceId, session.id),
          eq(s.auditEvents.action, 'broadcast.created'),
        ),
      )
      .orderBy(desc(s.auditEvents.createdAt))
      .limit(1);
    const sessionId = issued?.after?.authSessionId;
    if (typeof sessionId !== 'string') return false;
    const authorized = await tx.execute(
      sql`select 1 from auth_sessions a join users u on u.id=a.user_id join auth_identities i on i.id=a.identity_id join matches m on m.id=${session.matchId} join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where a.id=${sessionId} and a.user_id=${session.broadcasterId} and a.revoked_at is null and ${sessionIsCurrent(sql`a.expires_at`)} and u.disabled_at is null and u.anonymised_at is null and i.revoked_at is null and g.published_at is not null and g.archived_at is null and m.state<>'cancelled' and t.state not in ('cancelled','archived') and (t.organisation_id is null or o.approved_at is not null and o.suspended_at is null and exists(select 1 from organisation_games og where og.organisation_id=o.id and og.game_id=t.game_id and og.revoked_at is null)) and exists(select 1 from match_staff ms where ms.match_id=m.id and ms.user_id=a.user_id and ms.capability='broadcast' and ms.revoked_at is null)`,
    );
    return authorized.rows.length > 0;
  }
  async reconcile() {
    const sessions = await this.database.db
      .select()
      .from(s.streamSessions)
      .where(active)
      .limit(100);
    for (const item of sessions)
      await this.database.db.transaction(async (tx) => {
        await tx.execute(STAFF_LOCK);
        const [session] = await tx
          .select()
          .from(s.streamSessions)
          .where(and(eq(s.streamSessions.id, item.id), active));
        if (!session) return;
        const valid = await this.leaseValid(tx, session);
        const stale =
          Date.now() - +(session.lastHeartbeatAt ?? session.createdAt) > 60000;
        if (!valid || stale)
          await this.finish(
            tx,
            session,
            'unavailable',
            null,
            valid
              ? 'Broadcaster heartbeat expired'
              : 'Current publisher authority expired or was revoked',
          );
      });
  }
  async stopJob(payload: Record<string, unknown>) {
    if (
      typeof payload.sessionId !== 'string' ||
      typeof payload.room !== 'string'
    )
      throw new Error('Invalid broadcast shutdown job');
    const [session] = await this.database.db
      .select()
      .from(s.streamSessions)
      .where(eq(s.streamSessions.id, payload.sessionId));
    if (
      !session ||
      session.providerSessionId !== payload.room ||
      ['ready', 'live', 'interrupted'].includes(session.state)
    )
      throw new Error('Broadcast shutdown context changed');
    await this.provider.stop(payload.room);
  }
}
