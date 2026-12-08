import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import type { Principal } from '../common/principal';
@Injectable()
export class EmailGateway {
  configured() {
    return !!(process.env.RESEND_API_KEY && process.env.NOTIFICATION_FROM);
  }
  async send(i: { to: string; key: string; type: string; origin: string }) {
    if (!this.configured()) throw new Error('MAIL_NOT_CONFIGURED');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': i.key,
      },
      body: JSON.stringify({
        from: process.env.NOTIFICATION_FROM,
        to: [i.to],
        subject: 'Your Hiosis competition update',
        text: `You have a new Hiosis update: ${i.type.replaceAll(/[._:-]/g, ' ')}.\nOpen your private inbox: ${i.origin}/notifications\nSign in to view the details.`,
      }),
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`MAIL_HTTP_${response.status}`);
    const data = (await response.json()) as { id?: string };
    if (typeof data.id !== 'string') throw new Error('MAIL_RESPONSE_INVALID');
    return data.id;
  }
}
@Injectable()
export class NotificationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly email: EmailGateway,
  ) {}
  async inbox(a: Principal, offset = 0) {
    await this.access.session(a, false);
    if (!Number.isInteger(offset) || offset < 0 || offset > 1000000)
      throw new BadRequestException('Invalid page');
    const rows = (
      await this.database.db.execute<{
        id: string;
        type: string;
        essential: boolean;
        createdAt: string;
        readAt: string | null;
        teamId: string | null;
        tournamentId: string | null;
        payload: Record<string, unknown>;
      }>(
        sql`select n.id,n.type,n.essential,n.created_at as "createdAt",n.read_at as "readAt",n.team_id as "teamId",n.tournament_id as "tournamentId",n.payload from notifications n where n.user_id=${a.userId} and (n.essential or not exists(select 1 from notification_preferences p where p.user_id=n.user_id and p.channel='in_app' and p.type in ('*',n.type) and not p.enabled)) order by n.created_at desc,n.id desc limit 31 offset ${offset}`,
      )
    ).rows;
    const ids = rows.slice(0, 30).map((r) => r.id);
    const deliveries = ids.length
      ? (
          await this.database.db.execute(
            sql`select d.notification_id as "notificationId",d.channel,d.state,d.attempts,d.last_error_code as "lastErrorCode",d.next_attempt_at as "nextAttemptAt" from notification_deliveries d join notifications n on n.id=d.notification_id where n.user_id=${a.userId} and n.id in (${sql.join(
              ids.map((id) => sql`${id}`),
              sql`,`,
            )})`,
          )
        ).rows
      : [];
    const preferences = await this.database.db
      .select({
        channel: s.notificationPreferences.channel,
        type: s.notificationPreferences.type,
        enabled: s.notificationPreferences.enabled,
      })
      .from(s.notificationPreferences)
      .where(eq(s.notificationPreferences.userId, a.userId));
    return {
      items: rows.slice(0, 30).map((n) => ({
        ...n,
        payload: Object.fromEntries(
          Object.entries(n.payload).filter(
            ([key, value]) =>
              [
                'matchId',
                'teamId',
                'caseId',
                'offerId',
                'applicationId',
                'startsAt',
              ].includes(key) &&
              (typeof value === 'string' || value === null),
          ),
        ),
      })),
      hasMore: rows.length > 30,
      offset,
      deliveries,
      preferences,
      emailConfigured: this.email.configured(),
    };
  }
  async command(
    a: Principal,
    i: {
      action: 'read' | 'preference' | 'retry';
      id?: string;
      channel?: string;
      type?: string;
      enabled?: boolean;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await this.access.session(a, false, tx);
      if (i.action === 'preference') {
        if (
          !['in_app', 'email'].includes(i.channel ?? '') ||
          !/^\*$|^[a-z][a-z0-9_.:-]{0,79}$/.test(i.type ?? '') ||
          typeof i.enabled !== 'boolean'
        )
          throw new BadRequestException(
            'Choose a channel, notification type and preference',
          );
        await tx
          .insert(s.notificationPreferences)
          .values({
            userId: a.userId,
            channel: i.channel!,
            type: i.type!,
            enabled: i.enabled,
          })
          .onConflictDoUpdate({
            target: [
              s.notificationPreferences.userId,
              s.notificationPreferences.channel,
              s.notificationPreferences.type,
            ],
            set: {
              enabled: i.enabled,
              version: sql`${s.notificationPreferences.version}+1`,
            },
          });
        return { saved: true };
      }
      if (!i.id || !/^[0-9a-f-]{36}$/.test(i.id))
        throw new BadRequestException('Select a notification');
      const [n] = await tx
        .select()
        .from(s.notifications)
        .where(
          and(
            eq(s.notifications.id, i.id),
            eq(s.notifications.userId, a.userId),
          ),
        )
        .for('update');
      if (!n) throw new NotFoundException('Notification not found');
      if (i.action === 'read') {
        await tx
          .update(s.notifications)
          .set({ readAt: new Date() })
          .where(eq(s.notifications.id, n.id));
        return { read: true };
      }
      const [delivery] = await tx
        .select()
        .from(s.notificationDeliveries)
        .where(
          and(
            eq(s.notificationDeliveries.notificationId, n.id),
            eq(s.notificationDeliveries.channel, 'email'),
          ),
        )
        .for('update');
      if (
        !delivery ||
        delivery.attempts >= 6 ||
        !['failed', 'cancelled'].includes(delivery.state)
      )
        throw new BadRequestException(
          'Only a failed or skipped email can be retried',
        );
      if (!this.email.configured())
        throw new BadRequestException('Email delivery is not configured yet');
      // A provider may forget its deduplication key after 24 hours. Do not re-send an ambiguous old attempt.
      if (
        delivery.attempts > 0 &&
        Date.now() - +delivery.createdAt >= 23 * 3600000
      )
        throw new BadRequestException(
          'The safe email retry window has closed; the inbox record remains available',
        );
      await tx
        .update(s.notificationDeliveries)
        .set({
          state: 'pending',
          lastErrorCode: null,
          nextAttemptAt: sql`clock_timestamp()`,
        })
        .where(eq(s.notificationDeliveries.id, delivery.id));
      return { queued: true };
    });
  }
  async reconcile() {
    await this.scan();
    await this.deliver();
  }
  private async scan() {
    if (this.email.configured())
      await this.database.db.execute(
        sql`update notification_deliveries set state='pending',last_error_code=null,next_attempt_at=clock_timestamp() where state='failed' and attempts=0 and last_error_code='MAIL_NOT_CONFIGURED'`,
      );
    await this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('notification-reconcile'))`,
      );
      await tx.execute(
        sql`insert into notification_deliveries(notification_id,channel) select n.id,'email' from notifications n where n.created_at>clock_timestamp()-interval '23 hours' and (n.essential or coalesce((select p.enabled from notification_preferences p where p.user_id=n.user_id and p.channel='email' and p.type in ('*',n.type) order by p.type='*' limit 1),false)) and not exists(select 1 from notification_deliveries d where d.notification_id=n.id and d.channel='email') order by n.created_at,n.id limit 200 on conflict do nothing`,
      );
      // Reminders are deduplicated by match and its scheduled time. Schedule changes create a new reminder.
      await tx.execute(
        sql`insert into notifications(user_id,game_id,tournament_id,type,payload,essential,dedupe_key) select distinct p.user_id,t.game_id,t.id,'competition.deadline',jsonb_build_object('startsAt',t.registration_closes_at),false,'registration-deadline:'||t.id||':'||t.registration_closes_at from tournaments t join player_game_profiles p on p.game_id=t.game_id join users u on u.id=p.user_id where t.state='registration_open' and t.registration_closes_at>clock_timestamp() and t.registration_closes_at<=clock_timestamp()+interval '24 hours' and u.disabled_at is null and u.anonymised_at is null and exists(select 1 from rule_versions r where r.tournament_id=t.id and r.published_at is not null) on conflict do nothing`,
      );
      await tx.execute(
        sql`insert into notifications(user_id,game_id,tournament_id,team_id,type,payload,essential,dedupe_key) select tm.owner_id,t.game_id,t.id,tm.id,'waiting.offer_deadline',jsonb_build_object('offerId',o.id,'startsAt',o.expires_at),true,'offer-deadline:'||o.id from waiting_list_offers o join waiting_list_entries w on w.id=o.waiting_list_entry_id join teams tm on tm.id=w.team_id join tournaments t on t.id=o.tournament_id where o.state='pending' and o.expires_at>clock_timestamp() and o.expires_at<=clock_timestamp()+interval '1 hour' and t.state in ('registration_open','registration_closed') on conflict do nothing`,
      );
      await tx.execute(
        sql`insert into notifications(user_id,game_id,tournament_id,type,payload,essential,dedupe_key) select distinct people.user_id,t.game_id,m.tournament_id,'match.reminder',jsonb_build_object('matchId',m.id,'startsAt',m.scheduled_at),true,'reminder:'||m.id||':'||m.scheduled_at from matches m join tournaments t on t.id=m.tournament_id join lateral (select rp.user_id from match_participants mp join match_lineups ml on ml.participant_id=mp.id join roster_players rp on rp.id=ml.roster_player_id where mp.match_id=m.id union select ms.user_id from match_staff ms where ms.match_id=m.id and ms.revoked_at is null) people on true where m.state in ('scheduled','awaiting_attendance') and m.scheduled_at>clock_timestamp() and m.scheduled_at<=clock_timestamp()+interval '1 hour' and t.state not in ('cancelled','archived','completed') on conflict do nothing`,
      );
    });
  }
  private async deliver() {
    const claim = await this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`update notification_deliveries set state='failed',last_error_code='LEASE_EXHAUSTED' where state='running' and attempts>=6 and next_attempt_at<=clock_timestamp()`,
      );
      const row = (
        await tx.execute<{ id: string }>(
          sql`select id from notification_deliveries where channel='email' and attempts<6 and ((state='pending' and (next_attempt_at is null or next_attempt_at<=clock_timestamp())) or (state='running' and next_attempt_at<=clock_timestamp())) order by created_at,id for update skip locked limit 1`,
        )
      ).rows[0];
      if (!row) return null;
      const [delivery] = await tx
        .update(s.notificationDeliveries)
        .set({
          state: 'running',
          createdAt: sql`case when ${s.notificationDeliveries.attempts}=0 then clock_timestamp() else ${s.notificationDeliveries.createdAt} end`,
          attempts: sql`${s.notificationDeliveries.attempts}+1`,
          nextAttemptAt: new Date(Date.now() + 60000),
        })
        .where(eq(s.notificationDeliveries.id, row.id))
        .returning();
      return delivery;
    });
    if (!claim) return;
    const [n] = await this.database.db
      .select()
      .from(s.notifications)
      .where(eq(s.notifications.id, claim.notificationId));
    const [user] = await this.database.db
      .select()
      .from(s.users)
      .where(eq(s.users.id, n.userId));
    // Non-essential email is opt-in; a type-specific preference wins over '*'.
    const preferences = await this.database.db
      .select()
      .from(s.notificationPreferences)
      .where(
        and(
          eq(s.notificationPreferences.userId, n.userId),
          eq(s.notificationPreferences.channel, 'email'),
          sql`${s.notificationPreferences.type} in ('*',${n.type})`,
        ),
      );
    const optedIn = (
      preferences.find((p) => p.type === n.type) ??
      preferences.find((p) => p.type === '*')
    )?.enabled;
    const finish = async (
      state: typeof s.notificationDeliveries.$inferInsert.state,
      values: Partial<typeof s.notificationDeliveries.$inferInsert> = {},
    ) => {
      await this.database.db
        .update(s.notificationDeliveries)
        .set({ state, ...values })
        .where(
          and(
            eq(s.notificationDeliveries.id, claim.id),
            eq(s.notificationDeliveries.attempts, claim.attempts),
            eq(s.notificationDeliveries.state, 'running'),
          ),
        );
    };
    if (
      !user.email ||
      !user.emailVerifiedAt ||
      user.disabledAt ||
      user.anonymisedAt ||
      (!n.essential && !optedIn)
    ) {
      await finish('cancelled', { lastErrorCode: 'RECIPIENT_OR_PREFERENCE' });
      return;
    }
    if (!this.email.configured()) {
      await finish('failed', {
        attempts: 0,
        lastErrorCode: 'MAIL_NOT_CONFIGURED',
      });
      return;
    }
    if (Date.now() - +claim.createdAt >= 23 * 3600000) {
      await finish('failed', { lastErrorCode: 'SAFE_RETRY_WINDOW_EXPIRED' });
      return;
    }
    try {
      const origin = new URL(process.env.WEB_ORIGIN ?? '');
      if (
        !['http:', 'https:'].includes(origin.protocol) ||
        origin.username ||
        origin.password ||
        origin.pathname !== '/' ||
        origin.search ||
        origin.hash
      )
        throw new Error('MAIL_ORIGIN_INVALID');
      const id = await this.email.send({
        to: user.email,
        key: `hiosis-notification:${n.id}`,
        type: n.type,
        origin: origin.origin,
      });
      await finish('succeeded', {
        providerMessageId: id,
        deliveredAt: new Date(),
        lastErrorCode: null,
        nextAttemptAt: null,
      });
    } catch (e) {
      const code =
        e instanceof Error && /^MAIL_[A-Z_0-9]+$/.test(e.message)
          ? e.message
          : 'MAIL_TRANSPORT_ERROR';
      await finish(claim.attempts >= 6 ? 'failed' : 'pending', {
        lastErrorCode: code,
        nextAttemptAt: new Date(
          Date.now() + Math.min(3600000, 30000 * 2 ** claim.attempts),
        ),
      });
    }
  }
}
