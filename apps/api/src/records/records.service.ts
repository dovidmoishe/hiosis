import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { and, eq, desc, isNull, sql } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import { EligibilityService } from '../eligibility/eligibility.service';
import { STAFF_LOCK } from '../admin/staff.service';
import type { Principal } from '../common/principal';
@Injectable()
export class RecordsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly eligibility: EligibilityService,
  ) {}
  private awardTypes(rules: Record<string, unknown>, category: string) {
    const champion =
      category === 'official'
        ? 'official_championship'
        : category === 'community'
          ? 'community_win'
          : 'publisher_win';
    return [
      ...new Set(
        (Array.isArray(rules.achievementTypes) ? rules.achievementTypes : [])
          .map((type: unknown) => (type === 'champion' ? champion : type))
          .filter(
            (type): type is string =>
              typeof type === 'string' &&
              [
                'placement',
                'qualification',
                'participation',
                champion,
              ].includes(type),
          ),
      ),
    ];
  }
  async work(a: Principal, id: string) {
    let canIssue = false,
      canApproveIssuer = false;
    try {
      await this.access.resource(a, 'achievements:issue', {
        type: 'tournament',
        id,
      });
      canIssue = true;
    } catch (e) {
      if (!(e instanceof ForbiddenException)) throw e;
    }
    try {
      await this.access.session(a, true);
      await this.access.require(a.userId, 'admin:access', { type: 'platform' });
      await this.access.require(a.userId, 'staff:manage', { type: 'platform' });
      canApproveIssuer = true;
    } catch (e) {
      if (!(e instanceof ForbiddenException)) throw e;
    }
    if (!canIssue && !canApproveIssuer)
      throw new ForbiddenException(
        'Scoped achievement access or issuer approval permission is required',
      );
    const [event] = await this.database.db
      .select({ category: s.tournaments.category })
      .from(s.tournaments)
      .where(eq(s.tournaments.id, id));
    if (!event) throw new NotFoundException('Tournament not found');
    const issuers = await this.database.db
      .select()
      .from(s.achievementIssuers)
      .where(eq(s.achievementIssuers.tournamentId, id));
    const awards = await this.database.db
      .select()
      .from(s.achievements)
      .where(eq(s.achievements.tournamentId, id))
      .orderBy(desc(s.achievements.createdAt))
      .limit(100);
    const entries = (
      await this.database.db.execute<{ id: string; name: string }>(
        sql`select t.id,t.name from entries e join teams t on t.id=e.team_id where e.tournament_id=${id} order by t.name,t.id`,
      )
    ).rows;
    const players = (
      await this.database.db.execute<{ id: string; name: string }>(
        sql`select distinct u.id,case when u.anonymised_at is not null or u.disabled_at is not null then 'Former player' else u.display_name end as name from users u join roster_players rp on rp.user_id=u.id join match_lineups ml on ml.roster_player_id=rp.id join match_participants mp on mp.id=ml.participant_id join matches m on m.id=mp.match_id join result_revisions rr on rr.match_id=m.id where m.tournament_id=${id} and m.state='completed' and m.started_at is not null and rr.state='verified' order by name,u.id`,
      )
    ).rows;
    const rule = (
      await this.database.db
        .select()
        .from(s.ruleVersions)
        .where(
          and(
            eq(s.ruleVersions.tournamentId, id),
            sql`${s.ruleVersions.publishedAt} is not null`,
          ),
        )
        .orderBy(desc(s.ruleVersions.revision))
        .limit(1)
    )[0];
    return {
      canIssue,
      canApproveIssuer,
      issuers: issuers.map((i) => ({
        id: i.id,
        name: i.nameSnapshot,
        category: i.category,
        types: i.approvedTypes,
        revokedAt: i.revokedAt,
      })),
      awards,
      entries,
      players,
      types: this.awardTypes(rule?.rules ?? {}, event.category),
      onChain: 'deferred',
    };
  }
  async command(
    a: Principal,
    i: {
      tournamentId: string;
      action: 'approve_issuer' | 'issue';
      reason: string;
      teamId?: string;
      userId?: string;
      type?: string;
    },
  ) {
    if (i.reason.trim().length < 8 || i.reason.length > 500)
      throw new BadRequestException('Record the approval or award reason');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.session(a, true, tx);
      const [event] = await tx
        .select()
        .from(s.tournaments)
        .where(eq(s.tournaments.id, i.tournamentId));
      if (!event) throw new NotFoundException('Tournament not found');
      await this.eligibility.lockGame(tx, event.gameId);
      const [rule] = await tx
        .select()
        .from(s.ruleVersions)
        .where(
          and(
            eq(s.ruleVersions.tournamentId, event.id),
            sql`${s.ruleVersions.publishedAt} is not null`,
          ),
        )
        .orderBy(desc(s.ruleVersions.revision))
        .limit(1);
      if (!rule)
        throw new ConflictException('Publish approved achievement rules first');
      const permitted = [
        'placement',
        'qualification',
        'participation',
        event.category === 'official'
          ? 'official_championship'
          : event.category === 'community'
            ? 'community_win'
            : 'publisher_win',
      ];
      const types = this.awardTypes(rule.rules, event.category);
      if (i.action === 'approve_issuer') {
        await this.access.require(a.userId, 'admin:access', {
          type: 'platform',
        });
        await this.access.require(a.userId, 'staff:manage', {
          type: 'platform',
        });
        if (!types.length)
          throw new ConflictException(
            'No permitted achievement types are configured',
          );
        const old = await tx
          .select()
          .from(s.achievementIssuers)
          .where(
            and(
              eq(s.achievementIssuers.tournamentId, event.id),
              isNull(s.achievementIssuers.revokedAt),
            ),
          );
        if (old.length)
          throw new ConflictException(
            'An approved issuer already exists for this tournament',
          );
        const [issuer] = await tx
          .insert(s.achievementIssuers)
          .values({
            tournamentId: event.id,
            category: event.category,
            nameSnapshot:
              event.category === 'official'
                ? 'Immortalz Gaming'
                : typeof rule.rules.issuerName === 'string'
                  ? rule.rules.issuerName
                  : 'Tournament organiser',
            approvedBy: a.userId,
            approvedTypes: types,
          })
          .returning();
        await tx.insert(s.auditEvents).values({
          actorId: a.userId,
          actorKind: 'user',
          resourceType: 'achievement_issuer',
          resourceId: issuer.id,
          tournamentId: event.id,
          action: 'achievement.issuer_approved',
          reason: i.reason,
          requestId: randomUUID(),
        });
        return { issuerId: issuer.id };
      }
      await this.access.resource(
        a,
        'achievements:issue',
        { type: 'tournament', id: event.id },
        tx,
      );
      if (!i.type || !permitted.includes(i.type) || !!i.teamId === !!i.userId)
        throw new BadRequestException(
          'Select one eligible team or player and a permitted award type',
        );
      const [issuer] = await tx
        .select()
        .from(s.achievementIssuers)
        .where(
          and(
            eq(s.achievementIssuers.tournamentId, event.id),
            isNull(s.achievementIssuers.revokedAt),
          ),
        );
      if (
        !issuer ||
        issuer.category !== event.category ||
        !issuer.approvedTypes.includes(i.type)
      )
        throw new ConflictException(
          'The approved issuer does not permit this award',
        );
      const [snapshot] = await tx
        .select()
        .from(s.standingSnapshots)
        .where(
          and(
            eq(s.standingSnapshots.tournamentId, event.id),
            eq(s.standingSnapshots.final, true),
            isNull(s.standingSnapshots.supersededAt),
            sql`${s.standingSnapshots.publishedAt} is not null`,
          ),
        );
      if (!snapshot || event.state !== 'completed')
        throw new ConflictException(
          'Complete and verify the final standings before issuing awards',
        );
      const invalid = (
        await tx.execute(
          sql`select 1 where not exists(select 1 from standing_sources where snapshot_id=${snapshot.id}) or exists(select 1 from standing_sources src join result_revisions rr on rr.id=src.result_revision_id where src.snapshot_id=${snapshot.id} and rr.state<>'verified') or exists(select 1 from disputes where tournament_id=${event.id} and state in ('open','under_review','escalated'))`,
        )
      ).rows.length;
      if (invalid)
        throw new ConflictException(
          'Resolve the source results and reviews before awarding achievements',
        );
      const recipient = (
        await tx.execute<{
          entryId: string;
          teamId: string;
          position: number;
          progression: string;
        }>(
          sql`select e.id as "entryId",e.team_id as "teamId",sr.position,sr.progression from standing_rows sr join entries e on e.id=sr.entry_id where sr.snapshot_id=${snapshot.id} and (${i.teamId ?? null}::uuid is not null and e.team_id=${i.teamId ?? null}::uuid or ${i.userId ?? null}::uuid is not null and exists(select 1 from match_participants mp join match_lineups ml on ml.participant_id=mp.id join roster_players rp on rp.id=ml.roster_player_id join matches m on m.id=mp.match_id join result_revisions rr on rr.match_id=m.id where mp.entry_id=e.id and rp.user_id=${i.userId ?? null}::uuid and m.started_at is not null and m.state='completed' and rr.state='verified')) limit 1`,
        )
      ).rows[0];
      if (!recipient)
        throw new BadRequestException(
          'The recipient has no verified participation in this tournament',
        );
      if (
        ['official_championship', 'community_win', 'publisher_win'].includes(
          i.type,
        ) &&
        (recipient.position !== 1 || recipient.progression !== 'qualified')
      )
        throw new BadRequestException(
          'Only the verified champion can receive this title',
        );
      const qualification =
        i.type === 'qualification'
          ? (
              await tx.execute<{ id: string }>(
                sql`select pe.id from progression_events pe join result_revisions rr on rr.id=pe.source_result_id where pe.entry_id=${recipient.entryId} and pe.tournament_id=${event.id} and pe.state='qualified' and pe.superseded_at is null and rr.state='verified' order by pe.created_at desc limit 1`,
              )
            ).rows[0]
          : null;
      if (i.type === 'qualification' && !qualification)
        throw new BadRequestException(
          'This recipient is not a verified qualifier',
        );
      const basis = {
        schemaVersion: 1,
        competitionId: event.id,
        gameId: event.gameId,
        issuerId: issuer.id,
        category: event.category,
        snapshotId: snapshot.id,
        recipientId: i.teamId ?? i.userId!,
        recipientKind: i.teamId ? 'team' : 'player',
        type: i.type,
        placement: recipient.position,
        qualificationEventId: qualification?.id ?? null,
      };
      const recordHash = createHash('sha256')
        .update(JSON.stringify(basis))
        .digest('hex');
      const key = `award:${event.id}:${snapshot.id}:${i.type}:${basis.recipientKind}:${basis.recipientId}`;
      const [award] = await tx
        .insert(s.achievements)
        .values({
          tournamentId: event.id,
          issuerId: issuer.id,
          category: event.category,
          teamId: i.teamId,
          userId: i.userId,
          type: i.type,
          basisSnapshotId: snapshot.id,
          basis: { ...basis, recordHash },
          awardKey: key,
        })
        .onConflictDoNothing()
        .returning();
      if (!award) {
        const [old] = await tx
          .select()
          .from(s.achievements)
          .where(eq(s.achievements.awardKey, key));
        return { id: old.id, onChain: 'deferred' };
      }
      const recipients = i.userId
        ? [{ id: i.userId }]
        : (
            await tx.execute<{ id: string }>(
              sql`select distinct rp.user_id as id from roster_snapshots rs join roster_players rp on rp.roster_id=rs.id join entries e on e.id=rs.entry_id where e.tournament_id=${event.id} and e.team_id=${i.teamId!} and rs.locked_at is not null`,
            )
          ).rows;
      for (const user of recipients)
        await tx
          .insert(s.notifications)
          .values({
            userId: user.id,
            gameId: event.gameId,
            tournamentId: event.id,
            teamId: i.teamId,
            type: 'achievement.awarded',
            essential: true,
            dedupeKey: key,
            payload: { awardId: award.id },
          })
          .onConflictDoNothing();
      await tx.insert(s.auditEvents).values({
        actorId: a.userId,
        actorKind: 'user',
        resourceType: 'achievement',
        resourceId: award.id,
        tournamentId: event.id,
        action: 'achievement.awarded',
        requestId: randomUUID(),
        reason: i.reason,
        after: { recordHash, snapshotId: snapshot.id },
      });
      return { id: award.id, recordHash, onChain: 'deferred' };
    });
  }
}
