import { closeFixtureMarkets } from '../markets/close';
import { gameSource } from '../results/game-source';
import { PublicService } from '../public/public.service';
import { isDeepStrictEqual } from 'node:util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, desc, sql } from 'drizzle-orm';
import {
  randomUUID,
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import {
  EligibilityService,
  type EligibilityTx as Tx,
} from '../eligibility/eligibility.service';
import { GovernanceService } from '../admin/governance.service';
import { STAFF_LOCK } from '../admin/staff.service';
import type { Principal } from '../common/principal';
import { planDraw, type PlannedMatch } from './draw';
@Injectable()
export class MatchOpsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly publicViews: PublicService,
    private readonly access: AccessService,
    private readonly eligibility: EligibilityService,
    private readonly governance: GovernanceService,
  ) {}
  private reason(v: string) {
    if (v.trim().length < 8 || v.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return v.trim();
  }
  private async event(tx: Tx, id: string) {
    const [e] = await tx
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, id));
    if (!e) throw new NotFoundException('Competition not found');
    await this.eligibility.lockGame(tx, e.gameId);
    if (['draft', 'cancelled', 'archived', 'completed'].includes(e.state))
      throw new ConflictException(
        'Competition is not available for operations',
      );
    return e;
  }
  private async audit(
    tx: Tx,
    a: Principal,
    id: string,
    action: string,
    reason: string,
    data: Record<string, unknown> = {},
  ) {
    await tx.insert(s.auditEvents).values({
      actorId: a.userId,
      actorKind: 'user',
      action: `operations.${action}`,
      resourceType: 'tournament',
      resourceId: id,
      requestId: randomUUID(),
      reason,
      after: data,
    });
  }
  private async notice(
    tx: Tx,
    tournamentId: string,
    type: string,
    matchId?: string,
  ) {
    const rows = await tx.execute<{ id: string; gameId: string }>(
      sql`select distinct t.owner_id as id,e.game_id as "gameId" from entries e join teams t on t.id=e.team_id where e.tournament_id=${tournamentId} and e.released_at is null union select distinct rp.user_id as id,e.game_id as "gameId" from match_participants mp join entries e on e.id=mp.entry_id join roster_players rp on rp.roster_id=mp.roster_id where mp.tournament_id=${tournamentId} and e.released_at is null and (${matchId ?? null}::uuid is null or mp.match_id=${matchId ?? null}::uuid) union select ms.user_id as id,t.game_id as "gameId" from match_staff ms join matches m on m.id=ms.match_id join tournaments t on t.id=m.tournament_id where m.tournament_id=${tournamentId} and ms.revoked_at is null and (${matchId ?? null}::uuid is null or m.id=${matchId ?? null}::uuid)`,
    );
    for (const row of rows.rows)
      await tx.insert(s.notifications).values({
        userId: row.id,
        gameId: row.gameId,
        tournamentId,
        type,
        payload: { matchId: matchId ?? null },
        essential: true,
        dedupeKey: randomUUID(),
      });
  }
  private async rules(tx: Tx, id: string) {
    const [r] = await tx
      .select()
      .from(s.ruleVersions)
      .where(
        and(
          eq(s.ruleVersions.tournamentId, id),
          sql`${s.ruleVersions.publishedAt} is not null`,
        ),
      )
      .orderBy(desc(s.ruleVersions.revision))
      .limit(1);
    if (!r) throw new ConflictException('Published rules required');
    return r;
  }
  private async replacementImpact(tx: Tx, id: string, tournamentId: string) {
    const [draw] = await tx
      .select()
      .from(s.drawRevisions)
      .where(
        and(
          eq(s.drawRevisions.id, id),
          eq(s.drawRevisions.tournamentId, tournamentId),
        ),
      );
    if (!draw?.publishedAt || draw.supersededAt)
      throw new ConflictException('Select the current published draw');
    const [stage] = await tx
      .select()
      .from(s.stages)
      .where(eq(s.stages.id, draw.stageId));
    if (stage.state !== 'published')
      throw new ConflictException(
        'Only an unstarted published draw can be replaced',
      );
    const matches = await tx
      .select({
        id: s.matches.id,
        ordinal: s.matches.ordinal,
        state: s.matches.state,
        version: s.matches.version,
        startedAt: s.matches.startedAt,
        scheduledAt: s.matches.scheduledAt,
        scheduledEndAt: s.matches.scheduledEndAt,
      })
      .from(s.matches)
      .where(eq(s.matches.stageId, draw.stageId))
      .orderBy(s.matches.id);
    if (
      !matches.length ||
      matches.some(
        (m) =>
          m.startedAt ||
          !['scheduled', 'awaiting_attendance'].includes(m.state),
      )
    )
      throw new ConflictException(
        'Played, reviewed or cancelled matches require an explicit result ruling',
      );
    const evidence = await tx.execute(
      sql`select 1 from result_revisions r join matches m on m.id=r.match_id where m.stage_id=${draw.stageId} union all select 1 from stream_sessions ss join matches m on m.id=ss.match_id where m.stage_id=${draw.stageId} and ss.state in ('ready','live','interrupted') union all select 1 from disputes where tournament_id=${tournamentId} and state in ('open','under_review','escalated') limit 1`,
    );
    if (evidence.rows.length)
      throw new ConflictException(
        'Resolve result evidence, review cases and active feeds before replacing the draw',
      );
    const participants = (
      await tx.execute(
        sql`select p.id,p.match_id,p.entry_id,p.roster_id,p.position,p.attendance,t.name from match_participants p join matches m on m.id=p.match_id join entries e on e.id=p.entry_id join teams t on t.id=e.team_id where m.stage_id=${draw.stageId} order by p.id`,
      )
    ).rows;
    const staff = await tx
      .select({
        id: s.matchStaff.id,
        matchId: s.matchStaff.matchId,
        userId: s.matchStaff.userId,
        capability: s.matchStaff.capability,
        revokedAt: s.matchStaff.revokedAt,
      })
      .from(s.matchStaff)
      .innerJoin(s.matches, eq(s.matches.id, s.matchStaff.matchId))
      .where(eq(s.matches.stageId, draw.stageId))
      .orderBy(s.matchStaff.id);
    const rosters = (
      await tx.execute(
        sql`select distinct on (e.id) e.id as entry_id,r.id,r.revision,r.locked_at from entries e join roster_snapshots r on r.entry_id=e.id where e.tournament_id=${tournamentId} and e.released_at is null order by e.id,r.revision desc`,
      )
    ).rows;
    const data = {
      rosters,
      sourceDrawId: draw.id,
      sourceRevision: draw.revision,
      stageVersion: stage.version,
      matches,
      participants,
      staff,
    };
    return {
      ...data,
      fingerprint: createHash('sha256')
        .update(JSON.stringify(data))
        .digest('hex'),
    };
  }
  async draft(
    a: Principal,
    i: {
      tournamentId: string;
      method: string;
      order: string[];
      revision: number;
      reason: string;
      replaceDrawId?: string;
    },
    parent?: Tx,
  ) {
    return (parent ?? this.database.db).transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const e = await this.event(tx, i.tournamentId);
      await this.access.resource(
        a,
        'tournament:manage',
        { type: 'tournament', id: e.id },
        tx,
      );
      if (e.state !== 'participants_locked')
        throw new ConflictException(
          'Lock accepted participants before preparing draws',
        );
      const r = await this.rules(tx, e.id);
      if (i.method !== r.rules.drawMethod)
        throw new BadRequestException('Use the published draw method');
      const accepted = await tx
        .select()
        .from(s.entries)
        .where(
          and(eq(s.entries.tournamentId, e.id), isNull(s.entries.releasedAt)),
        )
        .orderBy(s.entries.id);
      const ids = accepted.map((x) => x.id);
      for (const entry of accepted) {
        const [roster] = await tx
          .select()
          .from(s.rosterSnapshots)
          .where(eq(s.rosterSnapshots.entryId, entry.id))
          .orderBy(desc(s.rosterSnapshots.revision))
          .limit(1);
        if (!roster?.lockedAt)
          throw new ConflictException('Every accepted roster must be locked');
        const check = await this.eligibility.checkpointInTransaction(tx, {
          teamId: entry.teamId,
          tournamentId: e.id,
          ruleVersionId: roster.ruleVersionId,
          checkpoint: 'roster_lock',
        });
        if (!check.allowed) return { blocked: true, decision: check };
      }
      const replacement = i.replaceDrawId
        ? await this.replacementImpact(tx, i.replaceDrawId, e.id)
        : null;
      if (replacement && replacement.sourceRevision !== i.revision)
        throw new ConflictException('Reload the current published draw');
      const maxStage = (
        await tx
          .select({ ordinal: s.stages.ordinal })
          .from(s.stages)
          .where(eq(s.stages.tournamentId, e.id))
          .orderBy(desc(s.stages.ordinal))
          .limit(1)
      )[0];
      let [stage] = await tx
        .select()
        .from(s.stages)
        .where(
          and(
            eq(s.stages.tournamentId, e.id),
            eq(
              s.stages.ordinal,
              replacement ? (maxStage?.ordinal ?? 0) + 1 : 1,
            ),
          ),
        );
      if (!stage)
        [stage] = await tx
          .insert(s.stages)
          .values({
            tournamentId: e.id,
            ruleVersionId: r.id,
            ordinal: replacement ? (maxStage?.ordinal ?? 0) + 1 : 1,
            name: replacement
              ? 'Replacement championship draw'
              : 'Championship draw',
            format: r.format,
            configuration: {},
            state: 'draft',
          })
          .returning();
      const [last] = await tx
        .select()
        .from(s.drawRevisions)
        .where(eq(s.drawRevisions.stageId, stage.id))
        .orderBy(desc(s.drawRevisions.revision))
        .limit(1);
      if (!replacement && (last?.revision ?? 0) !== i.revision)
        throw new ConflictException('Reload the latest draw revision');
      if (last?.publishedAt)
        throw new ConflictException(
          'Published draws are locked; preserve existing match identities',
        );
      const seed = randomBytes(24).toString('hex');
      let plan: PlannedMatch[];
      try {
        plan = planDraw(
          ids,
          r.format,
          i.method,
          seed,
          i.order,
          Number(r.rules.teamsPerHeat ?? 4),
          Number(r.rules.advance ?? 2),
          r.rules.byes === true,
          Number(r.rules.matchesPerStage ?? 1),
        );
      } catch (err) {
        throw new BadRequestException((err as Error).message);
      }

      const [draw] = await tx
        .insert(s.drawRevisions)
        .values({
          stageId: stage.id,
          tournamentId: e.id,
          revision: (last?.revision ?? 0) + 1,
          method: i.method,
          randomSeed: seed,
          inputs: {
            entries: ids,
            order: i.order,
            plan,
            ruleVersionId: r.id,
            ...(replacement ? { replacement } : {}),
          },
          reason: this.reason(i.reason),
          createdBy: a.userId,
        })
        .returning();
      await this.audit(tx, a, e.id, 'draw_drafted', i.reason, {
        drawId: draw.id,
        revision: draw.revision,
      });
      return draw;
    });
  }
  async publish(
    a: Principal,
    i: {
      tournamentId: string;
      drawId: string;
      revision: number;
      reason: string;
    },
    parent?: Tx,
  ) {
    return (parent ?? this.database.db).transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const e = await this.event(tx, i.tournamentId);
      await this.access.resource(
        a,
        'tournament:manage',
        { type: 'tournament', id: e.id },
        tx,
      );
      if (e.state !== 'participants_locked')
        throw new ConflictException('Competition participants changed');
      const [draw] = await tx
        .select()
        .from(s.drawRevisions)
        .where(
          and(
            eq(s.drawRevisions.id, i.drawId),
            eq(s.drawRevisions.tournamentId, e.id),
          ),
        );
      if (!draw || draw.revision !== i.revision || draw.publishedAt)
        throw new ConflictException('Select an unpublished current draw');
      const [latest] = await tx
        .select()
        .from(s.drawRevisions)
        .where(eq(s.drawRevisions.stageId, draw.stageId))
        .orderBy(desc(s.drawRevisions.revision))
        .limit(1);
      if (latest.id !== draw.id)
        throw new ConflictException('A newer draw exists');
      const r = await this.rules(tx, e.id);
      const entries = await tx
        .select()
        .from(s.entries)
        .where(
          and(eq(s.entries.tournamentId, e.id), isNull(s.entries.releasedAt)),
        )
        .orderBy(s.entries.id);
      const recorded = draw.inputs.entries as string[];
      if (
        entries.length !== recorded.length ||
        entries.some((x) => !recorded.includes(x.id)) ||
        draw.inputs.ruleVersionId !== r.id
      )
        throw new ConflictException('Accepted participants or rules changed');
      const plan = planDraw(
        recorded,
        r.format,
        draw.method,
        draw.randomSeed!,
        draw.inputs.order as string[],
        Number(r.rules.teamsPerHeat ?? 4),
        Number(r.rules.advance ?? 2),
        r.rules.byes === true,
        Number(r.rules.matchesPerStage ?? 1),
      );
      if (!isDeepStrictEqual(plan, draw.inputs.plan))
        throw new ConflictException(
          'Draw plan does not match its recorded inputs',
        );
      const rosters = new Map<string, typeof s.rosterSnapshots.$inferSelect>();
      for (const entry of entries) {
        const [roster] = await tx
          .select()
          .from(s.rosterSnapshots)
          .where(eq(s.rosterSnapshots.entryId, entry.id))
          .orderBy(desc(s.rosterSnapshots.revision))
          .limit(1);
        if (!roster?.lockedAt)
          throw new ConflictException('Locked roster required');
        const check = await this.eligibility.checkpointInTransaction(tx, {
          teamId: entry.teamId,
          tournamentId: e.id,
          ruleVersionId: roster.ruleVersionId,
          checkpoint: 'roster_lock',
        });
        if (!check.allowed) return { blocked: true, decision: check };
        rosters.set(entry.id, roster);
      }
      if (draw.inputs.replacement) {
        const recorded = draw.inputs.replacement as {
          sourceDrawId: string;
          fingerprint: string;
        };
        const current = await this.replacementImpact(
          tx,
          recorded.sourceDrawId,
          e.id,
        );
        if (current.fingerprint !== recorded.fingerprint)
          throw new ConflictException(
            'Replacement impact changed; prepare a new preview',
          );
        for (const old of current.matches)
          await tx
            .update(s.matches)
            .set({ state: 'cancelled', version: old.version + 1 })
            .where(eq(s.matches.id, old.id));
        const [source] = await tx
          .select()
          .from(s.drawRevisions)
          .where(eq(s.drawRevisions.id, current.sourceDrawId));
        await tx
          .update(s.drawRevisions)
          .set({ supersededAt: new Date() })
          .where(eq(s.drawRevisions.id, source.id));
        await tx
          .update(s.stages)
          .set({ state: 'cancelled', version: current.stageVersion + 1 })
          .where(eq(s.stages.id, source.stageId));
        await closeFixtureMarkets(
          tx,
          current.matches.map((old) => old.id),
        );
        await this.audit(tx, a, e.id, 'draw_replaced', this.reason(i.reason), {
          sourceDrawId: source.id,
          replacementDrawId: draw.id,
          impact: current,
        });
        await this.notice(tx, e.id, 'draw.replaced');
      }
      const matchIds = new Map<number, string>();
      for (const p of plan) {
        const [m] = await tx
          .insert(s.matches)
          .values({
            tournamentId: e.id,
            stageId: draw.stageId,
            ordinal: p.ordinal,
          })
          .returning();
        matchIds.set(p.ordinal, m.id);
        for (let position = 0; position < p.slots.length; position++) {
          const slot = p.slots[position];
          await tx.insert(s.drawSlots).values({
            drawRevisionId: draw.id,
            stageId: draw.stageId,
            tournamentId: e.id,
            matchId: m.id,
            position: position + 1,
            entryId: slot.entryId,
            sourceMatchId: slot.source ? matchIds.get(slot.source) : undefined,
            sourcePlacement: slot.placement,
            bye: slot.bye ?? false,
          });
          if (slot.entryId) {
            const roster = rosters.get(slot.entryId)!;
            const [participant] = await tx
              .insert(s.matchParticipants)
              .values({
                matchId: m.id,
                tournamentId: e.id,
                entryId: slot.entryId,
                rosterId: roster.id,
                position: position + 1,
              })
              .returning();
            const players = await tx
              .select()
              .from(s.rosterPlayers)
              .where(eq(s.rosterPlayers.rosterId, roster.id))
              .orderBy(s.rosterPlayers.substitute, s.rosterPlayers.id);
            if (players.length < r.lineupSize)
              throw new ConflictException(
                'Roster cannot supply the required lineup',
              );
            await tx.insert(s.matchLineups).values(
              players.slice(0, r.lineupSize).map((player) => ({
                participantId: participant.id,
                rosterId: roster.id,
                rosterPlayerId: player.id,
              })),
            );
          }
        }
      }
      const now = new Date();
      await tx
        .update(s.drawRevisions)
        .set({ publishedAt: now, lockedAt: now })
        .where(eq(s.drawRevisions.id, draw.id));
      await tx
        .update(s.stages)
        .set({
          state: 'published',
          lockedAt: now,
          configuration: {
            rounds: Math.max(...plan.map((p) => p.round)),
            plan: plan.map((p) => ({
              ordinal: p.ordinal,
              round: p.round,
              heat: p.heat,
            })),
          },
        })
        .where(eq(s.stages.id, draw.stageId));
      await this.audit(tx, a, e.id, 'draw_published', this.reason(i.reason), {
        drawId: draw.id,
        matches: plan.length,
      });
      await this.notice(tx, e.id, 'draw.published');
      return { matches: plan.length };
    });
  }
  async draws(a: Principal, id: string) {
    await this.access.resource(a, 'tournament:manage', {
      type: 'tournament',
      id,
    });
    return {
      entries: await this.database.db
        .select({ id: s.entries.id, name: s.teams.name, seed: s.entries.seed })
        .from(s.entries)
        .innerJoin(s.teams, eq(s.teams.id, s.entries.teamId))
        .where(
          and(eq(s.entries.tournamentId, id), isNull(s.entries.releasedAt)),
        ),
      items: await this.database.db
        .select()
        .from(s.drawRevisions)
        .where(eq(s.drawRevisions.tournamentId, id))
        .orderBy(
          desc(s.drawRevisions.createdAt),
          desc(s.drawRevisions.revision),
        ),
    };
  }
  async publicSchedule(id: string) {
    const { event, schedule } = await this.publicViews.event(id);
    return {
      event: { id: event.id, name: event.name, category: event.category },
      ...schedule,
    };
  }
  private seal(room: string, matchId: string) {
    const key = process.env.MATCH_ROOM_KEY;
    if (!key || !/^([a-f0-9]{64})$/i.test(key))
      throw new ConflictException('Private room encryption is not configured');
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
    cipher.setAAD(Buffer.from(matchId));
    return [
      iv.toString('base64'),
      Buffer.concat([cipher.update(room, 'utf8'), cipher.final()]).toString(
        'base64',
      ),
      cipher.getAuthTag().toString('base64'),
    ].join('.');
  }
  private unseal(value: string, matchId: string) {
    const key = process.env.MATCH_ROOM_KEY;
    if (!key || !/^([a-f0-9]{64})$/i.test(key))
      throw new ConflictException('Private room encryption is unavailable');
    const [iv, data, tag] = value.split('.');
    const cipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(key, 'hex'),
      Buffer.from(iv, 'base64'),
    );
    cipher.setAAD(Buffer.from(matchId));
    cipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      cipher.update(Buffer.from(data, 'base64')),
      cipher.final(),
    ]).toString('utf8');
  }
  async matchDetail(a: Principal, id: string) {
    await this.access.session(a, false);
    const [m] = await this.database.db
      .select()
      .from(s.matches)
      .where(eq(s.matches.id, id));
    if (!m) throw new NotFoundException('Match not found');
    const available = await this.database.db.execute<{
      communityOwner: boolean;
    }>(
      sql`select (t.category='community' and t.owner_id=${a.userId}) as "communityOwner" from tournaments t join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id where t.id=${m.tournamentId} and g.archived_at is null and t.state not in ('cancelled','archived') and (t.organisation_id is null or o.approved_at is not null and o.suspended_at is null and exists(select 1 from organisation_games og where og.organisation_id=o.id and og.game_id=t.game_id and og.revoked_at is null))`,
    );
    if (!available.rows.length)
      throw new ForbiddenException('Match operations are unavailable');
    let manager = false;
    let managerDenial: ForbiddenException | undefined;
    try {
      await this.access.resource(a, 'tournament:manage', {
        type: 'tournament',
        id: m.tournamentId,
      });
      manager = true;
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
      managerDenial = error;
    }
    const member = await this.database.db.execute(
      sql`select 1 from match_participants mp join roster_players rp on rp.roster_id=mp.roster_id where mp.match_id=${id} and rp.user_id=${a.userId}`,
    );
    let staff = false;
    const assigned = await this.database.db
      .select()
      .from(s.matchStaff)
      .where(
        and(
          eq(s.matchStaff.matchId, id),
          eq(s.matchStaff.userId, a.userId),
          isNull(s.matchStaff.revokedAt),
        ),
      );
    if (assigned.length) {
      for (const role of assigned) {
        try {
          await this.governance.matchPermission(a, id, role.capability);
          staff = true;
          break;
        } catch {
          /* Try another exact role. */
        }
      }
      if (!staff)
        throw new ForbiddenException('Current match staff authority required');
    }
    if (!manager && !member.rows.length && !staff) {
      if (available.rows[0].communityOwner && managerDenial)
        throw managerDenial;
      throw new ForbiddenException('Match access denied');
    }
    const [ops] = await this.database.db
      .select()
      .from(s.matchOperations)
      .where(eq(s.matchOperations.matchId, id))
      .orderBy(desc(s.matchOperations.revision))
      .limit(1);
    return {
      match: m,
      canManage:
        manager || assigned.some((role) => staff && role.capability === 'host'),
      room: ops?.encryptedRoomDetails
        ? this.unseal(ops.encryptedRoomDetails, id)
        : null,
      notes: manager || staff ? ops?.privateInstructions : null,
      participants: await this.database.db
        .select()
        .from(s.matchParticipants)
        .where(eq(s.matchParticipants.matchId, id)),
      lineups: (
        await this.database.db.execute(
          sql`select l.participant_id as "participantId",rp.user_id as "userId",rp.display_name_snapshot as name from match_lineups l join roster_players rp on rp.id=l.roster_player_id join match_participants mp on mp.id=l.participant_id where mp.match_id=${id}`,
        )
      ).rows,
      staff:
        manager || staff
          ? await this.database.db
              .select({
                userId: s.matchStaff.userId,
                role: s.matchStaff.capability,
              })
              .from(s.matchStaff)
              .where(
                and(
                  eq(s.matchStaff.matchId, id),
                  isNull(s.matchStaff.revokedAt),
                ),
              )
          : [],
    };
  }
  async schedule(
    a: Principal,
    i: {
      matchId: string;
      version: number;
      startsAt: string;
      durationMinutes: number;
      preparationMinutes: number;
      resource: string;
      reason: string;
    },
    parent?: Tx,
  ) {
    i.resource = i.resource.trim().toLowerCase();
    return (parent ?? this.database.db).transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [lookup] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.id, i.matchId));
      if (!lookup) throw new NotFoundException('Match not found');
      const e = await this.event(tx, lookup.tournamentId);
      await this.access.resource(
        a,
        'tournament:manage',
        { type: 'tournament', id: e.id },
        tx,
      );
      const [m] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.id, i.matchId))
        .for('update');
      const [stageHold] = await tx
        .select()
        .from(s.stages)
        .where(eq(s.stages.id, m.stageId));
      if (stageHold.state === 'paused')
        throw new ConflictException(
          'Resolve the competition review hold before rescheduling',
        );
      if (
        m.version !== i.version ||
        (m.startedAt && m.state !== 'under_review') ||
        !['scheduled', 'awaiting_attendance', 'under_review'].includes(m.state)
      )
        throw new ConflictException('Reload an unstarted match');
      if (m.state === 'under_review') {
        const evidence = await tx
          .select({ id: s.resultRevisions.id })
          .from(s.resultRevisions)
          .where(eq(s.resultRevisions.matchId, m.id))
          .limit(1);
        const downstream = await tx.execute(
          sql`select 1 from draw_slots d join matches x on x.id=d.match_id where d.source_match_id=${m.id} and x.started_at is not null limit 1`,
        );
        if (evidence.length || downstream.rows.length)
          throw new ConflictException(
            'Review result evidence and downstream impact before rescheduling',
          );
      }
      const start = new Date(i.startsAt),
        end = new Date(+start + i.durationMinutes * 60000),
        prep = i.preparationMinutes * 60000;
      if (!Number.isFinite(+start) || start < e.startsAt)
        throw new BadRequestException(
          'Schedule must be at or after competition start',
        );
      const conflict = await tx.execute(
        sql`select x.id from matches x where x.id<>${m.id} and x.state<>'cancelled' and x.scheduled_at is not null and x.scheduled_at - make_interval(mins=>coalesce((select (next_schedule->>'preparationMinutes')::int from schedule_changes where match_id=x.id order by created_at desc,id desc limit 1),0)) < ${new Date(+end + prep).toISOString()}::timestamptz and x.scheduled_end_at + make_interval(mins=>coalesce((select (next_schedule->>'preparationMinutes')::int from schedule_changes where match_id=x.id order by created_at desc,id desc limit 1),0)) > ${new Date(+start - prep).toISOString()}::timestamptz and (exists(select 1 from match_participants p join entries en on en.id=p.entry_id join match_participants q on q.match_id=${m.id} join entries en2 on en2.id=q.entry_id where p.match_id=x.id and en.team_id=en2.team_id) or exists(select 1 from match_lineups l join match_participants p on p.id=l.participant_id join roster_players rp on rp.id=l.roster_player_id join match_lineups l2 on true join match_participants q on q.id=l2.participant_id join roster_players rp2 on rp2.id=l2.roster_player_id where p.match_id=x.id and q.match_id=${m.id} and rp.user_id=rp2.user_id) or exists(select 1 from match_staff a join match_staff b on a.user_id=b.user_id where a.match_id=x.id and b.match_id=${m.id} and a.revoked_at is null and b.revoked_at is null) or (${i.resource}<>'' and (select next_schedule->>'resource' from schedule_changes where match_id=x.id order by created_at desc,id desc limit 1)=${i.resource})) limit 1`,
      );
      if (conflict.rows.length)
        throw new ConflictException(
          'Schedule overlaps a team, player, staff member or production resource',
        );
      const sources = await tx.execute<{ scheduledEndAt: string | null }>(
        sql`select x.scheduled_end_at as "scheduledEndAt" from draw_slots d join matches source on source.id=d.source_match_id join stages st on st.id=source.stage_id join rule_versions rv on rv.id=st.rule_version_id join matches x on x.stage_id=source.stage_id and x.ordinal between source.ordinal-coalesce((rv.rules->>'matchesPerStage')::int,1)+1 and source.ordinal join draw_revisions r on r.id=d.draw_revision_id where d.match_id=${m.id} and r.published_at is not null and r.superseded_at is null and not exists(select 1 from result_revisions bye where bye.match_id=x.id and bye.state='verified' and bye.observation_basis='staff_bye')`,
      );
      if (
        sources.rows.some(
          (x) =>
            !x.scheduledEndAt || +new Date(x.scheduledEndAt) + prep > +start,
        )
      )
        throw new ConflictException(
          'Schedule source matches before future qualification slots',
        );
      const frozenRules = await this.rules(tx, e.id);
      const seriesLength = Number(frozenRules.rules.matchesPerStage ?? 1);
      const blockedChild = await tx.execute(
        sql`select 1 from draw_slots d join draw_revisions dr on dr.id=d.draw_revision_id join matches child on child.id=d.match_id where dr.published_at is not null and dr.superseded_at is null and d.source_match_id in (select sibling.id from matches sibling where sibling.stage_id=${m.stageId} and (sibling.ordinal-1)/${seriesLength}::int=(${m.ordinal}-1)/${seriesLength}::int) and child.scheduled_at is not null and child.scheduled_at<${new Date(+end + prep).toISOString()}::timestamptz limit 1`,
      );
      if (blockedChild.rows.length)
        throw new ConflictException(
          'Reschedule downstream qualification matches before moving their source series',
        );
      await tx.insert(s.scheduleChanges).values({
        matchId: m.id,
        previousSchedule: {
          state: m.state,
          actualStart: m.startedAt?.toISOString() ?? null,
          actualEnd: m.endedAt?.toISOString() ?? null,
          startsAt: m.scheduledAt?.toISOString() ?? null,
          endsAt: m.scheduledEndAt?.toISOString() ?? null,
        },
        nextSchedule: {
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          resource: i.resource,
          preparationMinutes: i.preparationMinutes,
        },
        changedBy: a.userId,
        reason: this.reason(i.reason),
      });
      await tx
        .update(s.matches)
        .set({
          scheduledAt: start,
          scheduledEndAt: end,
          version: m.version + 1,
          ...(m.state === 'under_review'
            ? { state: 'scheduled' as const, startedAt: null, endedAt: null }
            : {}),
        })
        .where(eq(s.matches.id, m.id));
      if (m.state === 'under_review')
        await tx
          .update(s.matchParticipants)
          .set({ attendance: 'pending', checkedBy: null, checkedAt: null })
          .where(eq(s.matchParticipants.matchId, m.id));
      await this.audit(tx, a, e.id, 'scheduled', i.reason, { matchId: m.id });
      await this.notice(tx, e.id, 'match.schedule_changed', m.id);
      return { startsAt: start, endsAt: end };
    });
  }
  async command(
    a: Principal,
    i: {
      matchId: string;
      version: number;
      action: string;
      reason: string;
      participantId?: string;
      attendance?: string;
      room?: string;
      notes?: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [lookup] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.id, i.matchId));
      if (!lookup) throw new NotFoundException('Match not found');
      const e = await this.event(tx, lookup.tournamentId);
      try {
        await this.access.resource(
          a,
          'tournament:manage',
          { type: 'tournament', id: e.id },
          tx,
        );
      } catch {
        await this.governance.matchPermission(a, i.matchId, 'host', tx);
      }
      const [m] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.id, i.matchId))
        .for('update');
      if (m.version !== i.version)
        throw new ConflictException('Match changed; reload it');
      if (['completed', 'cancelled'].includes(m.state))
        throw new ConflictException('Historical match operations are locked');
      const now = new Date();
      let state = m.state;
      const update: Partial<typeof s.matches.$inferInsert> = {
        version: m.version + 1,
      };
      if (i.action === 'details') {
        const [last] = await tx
          .select()
          .from(s.matchOperations)
          .where(eq(s.matchOperations.matchId, m.id))
          .orderBy(desc(s.matchOperations.revision))
          .limit(1);
        await tx.insert(s.matchOperations).values({
          matchId: m.id,
          revision: (last?.revision ?? 0) + 1,
          encryptedRoomDetails:
            i.room === undefined
              ? last?.encryptedRoomDetails
              : i.room
                ? this.seal(i.room, m.id)
                : null,
          privateInstructions: i.notes ?? last?.privateInstructions,
          createdBy: a.userId,
          reason: this.reason(i.reason),
        });
      } else if (i.action === 'attendance') {
        if (
          !['scheduled', 'awaiting_attendance'].includes(m.state) ||
          !i.participantId ||
          !['present', 'absent', 'excused'].includes(i.attendance ?? '')
        )
          throw new BadRequestException(
            'Select a current participant and attendance state',
          );
        const [p] = await tx
          .update(s.matchParticipants)
          .set({
            attendance: i.attendance,
            checkedBy: a.userId,
            checkedAt: now,
          })
          .where(
            and(
              eq(s.matchParticipants.id, i.participantId),
              eq(s.matchParticipants.matchId, m.id),
            ),
          )
          .returning();
        if (!p)
          throw new BadRequestException(
            'Participant does not belong to this match',
          );
        state = 'awaiting_attendance';
      } else if (i.action === 'start') {
        const [stage] = await tx
          .select()
          .from(s.stages)
          .where(eq(s.stages.id, m.stageId));
        if (stage.state === 'paused')
          throw new ConflictException(
            'Resolve the competition review hold before starting',
          );
        if (
          !['scheduled', 'awaiting_attendance'].includes(m.state) ||
          !m.scheduledAt ||
          m.scheduledAt > now ||
          e.startsAt > now
        )
          throw new ConflictException('Match is not due to start');
        const slots = await tx
          .select()
          .from(s.drawSlots)
          .where(eq(s.drawSlots.matchId, m.id));
        const participants = await tx
          .select()
          .from(s.matchParticipants)
          .where(eq(s.matchParticipants.matchId, m.id));
        if (
          participants.length < 2 ||
          slots.some((x) => x.bye) ||
          slots.length !== participants.length ||
          participants.some((p) => p.attendance !== 'present')
        )
          throw new ConflictException(
            'Resolve qualification, byes and attendance before starting',
          );
        const r = await this.rules(tx, e.id);
        for (const p of participants) {
          const [entry] = await tx
            .select()
            .from(s.entries)
            .where(eq(s.entries.id, p.entryId));
          if (entry.releasedAt)
            throw new ConflictException('A participant entry was released');
          const [roster] = await tx
            .select()
            .from(s.rosterSnapshots)
            .where(eq(s.rosterSnapshots.id, p.rosterId));
          const check = await this.eligibility.checkpointInTransaction(tx, {
            teamId: entry.teamId,
            tournamentId: e.id,
            ruleVersionId: roster.ruleVersionId,
            checkpoint: 'competition_start',
          });
          if (!check.allowed) return { blocked: true, decision: check };
          const lineup = await tx
            .select()
            .from(s.matchLineups)
            .where(eq(s.matchLineups.participantId, p.id));
          if (lineup.length !== r.lineupSize)
            throw new ConflictException('Lineup is incomplete');
        }
        const roles = await tx
          .select()
          .from(s.matchStaff)
          .where(
            and(eq(s.matchStaff.matchId, m.id), isNull(s.matchStaff.revokedAt)),
          );
        const connected = !!(await gameSource(tx, m.id));
        if (
          !roles.some((x) => x.capability === 'host') ||
          (!connected && !roles.some((x) => x.capability === 'audit')) ||
          (r.rules.broadcastRequired &&
            !roles.some((x) => x.capability === 'broadcast'))
        )
          throw new ConflictException(
            'Assign required match staff before starting',
          );
        for (const member of roles.filter((x) =>
          ['audit', 'verify'].includes(x.capability),
        )) {
          const conflict = await tx.execute(
            sql`select 1 from match_participants p join entries en on en.id=p.entry_id join teams t on t.id=en.team_id where p.match_id=${m.id} and (t.owner_id=${member.userId} or exists(select 1 from team_members tm where tm.team_id=t.id and tm.user_id=${member.userId} and tm.left_at is null) or exists(select 1 from roster_players rp where rp.roster_id=p.roster_id and rp.user_id=${member.userId}))`,
          );
          if (conflict.rows.length)
            throw new ConflictException(
              'Staff conflict of interest requires reassignment',
            );
        }
        state = 'in_progress';
        update.startedAt = now;
        await tx
          .update(s.stages)
          .set({ state: 'in_progress' })
          .where(eq(s.stages.id, m.stageId));
        await tx
          .update(s.tournaments)
          .set({ state: 'in_progress', version: e.version + 1 })
          .where(eq(s.tournaments.id, e.id));
      } else if (i.action === 'end') {
        if (m.state !== 'in_progress')
          throw new ConflictException('Only a running match can end');
        state = 'awaiting_results';
        update.endedAt = now;
      } else if (i.action === 'interrupt') {
        if (m.state !== 'in_progress')
          throw new ConflictException(
            'Only a running match can be interrupted',
          );
        state = 'under_review';
      } else if (['no_show', 'forfeit'].includes(i.action)) {
        const r = await this.rules(tx, e.id);
        if (
          !m.scheduledAt ||
          +now < +m.scheduledAt + Number(r.rules.noShowMinutes ?? 10) * 60000 ||
          !['scheduled', 'awaiting_attendance'].includes(m.state)
        )
          throw new ConflictException('No-show grace has not elapsed');
        const absent = await tx
          .select()
          .from(s.matchParticipants)
          .where(
            and(
              eq(s.matchParticipants.matchId, m.id),
              eq(s.matchParticipants.attendance, 'absent'),
            ),
          );
        if (!absent.length)
          throw new ConflictException('Record missing attendance first');
        state = 'under_review';
      } else if (i.action === 'cancel') {
        state = 'cancelled';
        update.cancellationReason = this.reason(i.reason);
        if (m.startedAt) update.endedAt = now;
      } else
        throw new BadRequestException(
          'Unsupported operation; verified completion belongs to results review',
        );
      await tx
        .update(s.matches)
        .set({ ...update, state })
        .where(eq(s.matches.id, m.id));
      await this.audit(tx, a, e.id, i.action, this.reason(i.reason), {
        matchId: m.id,
        previousState: m.state,
        state,
      });
      if (state === 'in_progress' || state === 'cancelled')
        await closeFixtureMarkets(tx, [m.id]);
      await this.notice(tx, e.id, `match.${i.action}`, m.id);
      return { state };
    });
  }
  async mine(a: Principal) {
    await this.access.session(a, false);
    return {
      items: (
        await this.database.db.execute(
          sql`select distinct m.id,m.ordinal,m.state,m.scheduled_at as "scheduledAt",m.scheduled_end_at as "scheduledEndAt",t.name as "tournamentName",m.tournament_id as "tournamentId" from matches m join tournaments t on t.id=m.tournament_id where t.published_at is not null and (exists(select 1 from match_staff ms where ms.match_id=m.id and ms.user_id=${a.userId} and ms.revoked_at is null) or exists(select 1 from match_participants p join entries e on e.id=p.entry_id join teams tm on tm.id=e.team_id where p.match_id=m.id and (tm.owner_id=${a.userId} or exists(select 1 from roster_players rp where rp.roster_id=p.roster_id and rp.user_id=${a.userId})))) order by m.scheduled_at nulls last,m.id limit 200`,
        )
      ).rows,
    };
  }
}
