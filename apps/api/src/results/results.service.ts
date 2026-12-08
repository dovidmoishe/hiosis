import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, desc, isNull, sql, inArray } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import { GovernanceService } from '../admin/governance.service';
import { STAFF_LOCK } from '../admin/staff.service';
import {
  EligibilityService,
  type EligibilityTx as Tx,
} from '../eligibility/eligibility.service';
import type { Principal } from '../common/principal';
import { validateScores, units, decimal, type ScoreInput } from './scoring';
import { copyGameSource, gameSource } from './game-source';
import type { GameFinish } from './game-events';
type StandingStat = {
  entry: typeof s.entries.$inferSelect;
  played: number;
  wins: number;
  losses: number;
  points: bigint;
  round: number;
  rank: number;
  state: typeof s.progressionEvents.$inferSelect.state;
};
// A game host publishes as the system; userId is the fixture's publisher of record.
type Actor = Principal & { system?: boolean };
@Injectable()
export class ResultsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly governance: GovernanceService,
    private readonly eligibility: EligibilityService,
  ) {}
  private reason(value: string) {
    if (value.trim().length < 8 || value.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return value.trim();
  }
  private async context(tx: Tx, id: string) {
    const [m] = await tx.select().from(s.matches).where(eq(s.matches.id, id));
    if (!m) throw new NotFoundException('Match not found');
    const [e] = await tx
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, m.tournamentId));
    await this.eligibility.lockGame(tx, e.gameId);
    const [match] = await tx
      .select()
      .from(s.matches)
      .where(eq(s.matches.id, id))
      .for('update');
    const [stage] = await tx
      .select()
      .from(s.stages)
      .where(eq(s.stages.id, m.stageId));
    const [rule] = await tx
      .select()
      .from(s.ruleVersions)
      .where(eq(s.ruleVersions.id, stage.ruleVersionId));
    const published = await tx
      .select()
      .from(s.drawRevisions)
      .where(
        and(
          eq(s.drawRevisions.stageId, stage.id),
          isNull(s.drawRevisions.supersededAt),
          sql`${s.drawRevisions.publishedAt} is not null`,
        ),
      );
    if (!rule?.publishedAt || !published.length)
      throw new ConflictException(
        'Publish the competition rules and draw first',
      );
    return { match, event: e, stage, rule, draw: published[0] };
  }
  private async audit(
    tx: Tx,
    a: Actor,
    eventId: string,
    id: string,
    action: string,
    reason: string,
    data: Record<string, unknown> = {},
  ) {
    await tx.insert(s.auditEvents).values({
      actorId: a.system ? null : a.userId,
      actorKind: a.system ? 'system' : 'user',
      tournamentId: eventId,
      resourceType: 'result',
      resourceId: id,
      action: `result.${action}`,
      reason: this.reason(reason),
      requestId: randomUUID(),
      after: a.system ? { ...data, source: 'game_host' } : data,
    });
  }
  private async notices(
    tx: Tx,
    eventId: string,
    type: string,
    key: string,
    matchId?: string,
  ) {
    const people = (
      await tx.execute<{ id: string; gameId: string }>(
        sql`select distinct rp.user_id as id,t.game_id as "gameId" from entries e join tournaments t on t.id=e.tournament_id join roster_snapshots rs on rs.entry_id=e.id join roster_players rp on rp.roster_id=rs.id where e.tournament_id=${eventId} union select owner_id as id,game_id as "gameId" from tournaments where id=${eventId} union select distinct ms.user_id as id,t.game_id as "gameId" from match_staff ms join matches m on m.id=ms.match_id join tournaments t on t.id=m.tournament_id where m.tournament_id=${eventId} and ms.revoked_at is null and (${matchId ?? null}::uuid is null or ms.match_id=${matchId ?? null}::uuid)`,
      )
    ).rows;
    for (const p of people)
      await tx
        .insert(s.notifications)
        .values({
          userId: p.id,
          gameId: p.gameId,
          tournamentId: eventId,
          type,
          payload: { matchId: matchId ?? null },
          essential: true,
          dedupeKey: `${type}:${key}`,
        })
        .onConflictDoNothing();
  }
  async work(a: Principal, id: string) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const c = await this.context(tx, id);
      let auditor = false,
        verifier = false;
      try {
        await this.governance.matchPermission(a, id, 'audit', tx);
        auditor = true;
      } catch (e) {
        if (!(e instanceof ForbiddenException)) throw e;
      }
      try {
        await this.governance.matchPermission(a, id, 'verify', tx);
        verifier = true;
      } catch (e) {
        if (!(e instanceof ForbiddenException)) throw e;
      }
      if (!auditor && !verifier)
        throw new ForbiddenException(
          'Assigned auditor or verifier access required',
        );
      const participants = (
        await tx.execute<{ id: string; name: string }>(
          sql`select p.id,t.name from match_participants p join entries e on e.id=p.entry_id join teams t on t.id=e.team_id where p.match_id=${id} order by p.position`,
        )
      ).rows;
      const revisions = await tx
        .select()
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.matchId, id))
        .orderBy(desc(s.resultRevisions.revision));
      const scores = revisions.length
        ? await tx
            .select()
            .from(s.resultScores)
            .where(
              inArray(
                s.resultScores.resultRevisionId,
                revisions.map((r) => r.id),
              ),
            )
        : [];
      const observations = revisions.length
        ? await tx
            .select({
              resultRevisionId: s.auditMaterials.resultRevisionId,
              writtenObservation: s.auditMaterials.writtenObservation,
            })
            .from(s.auditMaterials)
            .where(
              inArray(
                s.auditMaterials.resultRevisionId,
                revisions.map((r) => r.id),
              ),
            )
        : [];
      const [session] = await tx
        .select()
        .from(s.authSessions)
        .where(eq(s.authSessions.id, a.sessionId!));
      return {
        match: c.match,
        format: c.rule.format,
        auditor,
        verifier,
        participants,
        revisions,
        scores,
        observations,
        viewExpiresAt: session.staffVerifiedUntil,
      };
    });
  }
  async draft(
    a: Principal,
    i: {
      matchId: string;
      version: number;
      scores: ScoreInput[];
      observation: string;
      reason: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const c = await this.context(tx, i.matchId);
      await this.governance.matchPermission(a, i.matchId, 'audit', tx);
      if (
        c.match.version !== i.version ||
        c.stage.state === 'paused' ||
        !['awaiting_results', 'under_review', 'scheduled'].includes(
          c.match.state,
        )
      )
        throw new ConflictException('Reload a match awaiting staff results');
      const participants = await tx
        .select()
        .from(s.matchParticipants)
        .where(eq(s.matchParticipants.matchId, i.matchId));
      const slots = await tx
        .select()
        .from(s.drawSlots)
        .where(
          and(
            eq(s.drawSlots.matchId, i.matchId),
            eq(s.drawSlots.drawRevisionId, c.draw.id),
          ),
        );
      const bye =
        participants.length === 1 &&
        (slots.some((x) => x.bye) ||
          (c.rule.format === 'placement_heats' &&
            c.rule.rules.byes === true &&
            slots.length === 1));
      // Connected fixtures take played results from the game; staff settle byes and no-shows.
      if (c.match.endedAt && (await gameSource(tx, i.matchId)))
        throw new ConflictException(
          'This fixture receives its result from the game',
        );
      if (!bye && !c.match.endedAt && c.match.state !== 'under_review')
        throw new ConflictException(
          'Finish actual play or record a reviewed no-show before entering scores',
        );
      if (!bye && !c.match.endedAt) {
        const noShow = await tx.execute(
          sql`select 1 from audit_events where resource_id=${c.event.id} and action in ('operations.no_show','operations.forfeit') and after->>'matchId'=${i.matchId} limit 1`,
        );
        if (
          !noShow.rows.length ||
          !i.scores.some((s) => s.outcome === 'forfeit')
        )
          throw new ConflictException(
            'Unplayed results require a recorded no-show and a forfeited participant',
          );
      }
      if (
        slots.some((x) => x.sourceMatchId) &&
        participants.length !== slots.filter((x) => !x.bye).length
      )
        throw new ConflictException('Resolve all qualifying slots first');
      if (i.observation.trim().length < 8 || i.observation.length > 4000)
        throw new BadRequestException('Record your actual observation basis');
      const [latest] = await tx
        .select()
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.matchId, i.matchId))
        .orderBy(desc(s.resultRevisions.revision))
        .limit(1);
      if (latest && ['draft', 'submitted', 'verified'].includes(latest.state))
        throw new ConflictException(
          'Resolve the existing draft or use a correction review',
        );
      let scores: ReturnType<typeof validateScores>;
      try {
        scores = validateScores(
          participants.map((p) => p.id),
          i.scores,
          c.rule.format,
          c.rule.rules.placementPoints as number[],
        );
      } catch (e) {
        throw new BadRequestException(
          e instanceof Error ? e.message : 'Invalid scores',
        );
      }
      const [result] = await tx
        .insert(s.resultRevisions)
        .values({
          matchId: i.matchId,
          tournamentId: c.event.id,
          ruleVersionId: c.rule.id,
          revision: (latest?.revision ?? 0) + 1,
          enteredBy: a.userId,
          observationBasis: bye ? 'staff_bye' : 'staff_observation',
          reason: this.reason(i.reason),
        })
        .returning();
      await tx.insert(s.resultScores).values(
        scores.map((x) => ({
          ...x,
          resultRevisionId: result.id,
          matchId: i.matchId,
          metrics: {},
        })),
      );
      await tx.insert(s.auditMaterials).values({
        resultRevisionId: result.id,
        writtenObservation: i.observation.trim(),
        attachedBy: a.userId,
      });
      await this.audit(tx, a, c.event.id, result.id, 'drafted', i.reason);
      return result;
    });
  }
  async command(
    a: Principal,
    i: {
      resultId: string;
      version: number;
      action: 'submit' | 'reject' | 'verify';
      reason: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [r] = await tx
        .select()
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.id, i.resultId));
      if (!r) throw new NotFoundException('Result not found');
      const c = await this.context(tx, r.matchId);
      await this.governance.matchPermission(
        a,
        r.matchId,
        i.action === 'submit' ? 'audit' : 'verify',
        tx,
      );
      if (r.version !== i.version)
        throw new ConflictException('Reload the result revision');
      if (i.action === 'submit') {
        if (r.state !== 'draft' || r.observationBasis === 'staff_correction')
          throw new ConflictException('Select an initial draft');
        await tx
          .update(s.resultRevisions)
          .set({
            state: 'submitted',
            submittedAt: new Date(),
            version: r.version + 1,
          })
          .where(eq(s.resultRevisions.id, r.id));
        await this.notices(tx, c.event.id, 'result.submitted', r.id, r.matchId);
      } else if (i.action === 'reject') {
        if (
          !['draft', 'submitted'].includes(r.state) ||
          r.observationBasis === 'staff_correction'
        )
          throw new ConflictException('Select an unpublished initial result');
        await tx
          .update(s.resultRevisions)
          .set({ state: 'rejected', version: r.version + 1 })
          .where(eq(s.resultRevisions.id, r.id));
        await tx
          .update(s.matches)
          .set({ state: 'under_review', version: c.match.version + 1 })
          .where(eq(s.matches.id, r.matchId));
      } else {
        if (r.state !== 'submitted' || c.stage.state === 'paused')
          throw new ConflictException(
            'Select a submitted result in an unpaused stage',
          );
        const reviews = await tx
          .select()
          .from(s.disputes)
          .where(
            and(
              eq(s.disputes.tournamentId, c.event.id),
              sql`${s.disputes.state} in ('open','under_review','escalated')`,
            ),
          );
        if (reviews.length)
          throw new ConflictException(
            'Resolve active competition reviews first',
          );
        await this.validateRevision(tx, r);
        await tx
          .update(s.resultRevisions)
          .set({
            state: 'verified',
            verifiedBy: a.userId,
            verifiedAt: new Date(),
            version: r.version + 1,
          })
          .where(eq(s.resultRevisions.id, r.id));
        await tx
          .update(s.matches)
          .set({ state: 'completed', version: c.match.version + 1 })
          .where(eq(s.matches.id, r.matchId));
        await this.afterPublication(tx, a, c.event.id, c.match, r.id);
      }
      await this.audit(tx, a, c.event.id, r.id, i.action, i.reason);
      return {
        state:
          i.action === 'submit'
            ? 'submitted'
            : i.action === 'reject'
              ? 'rejected'
              : 'verified',
      };
    });
  }
  private async afterPublication(
    tx: Tx,
    a: Actor,
    eventId: string,
    match: typeof s.matches.$inferSelect,
    resultId: string,
  ) {
    if (match.startedAt && match.endedAt) {
      const teams = (
        await tx.execute<{ teamId: string }>(
          sql`select distinct e.team_id as "teamId" from match_participants p join entries e on e.id=p.entry_id where p.match_id=${match.id}`,
        )
      ).rows;
      for (const team of teams)
        await tx
          .insert(s.teamActivity)
          .values({
            teamId: team.teamId,
            type: 'verified_match',
            sourceKey: `verified:${match.id}:${team.teamId}`,
            occurredAt: match.endedAt,
            details: { matchId: match.id },
          })
          .onConflictDoNothing();
    }
    await this.rebuild(tx, a, eventId);
    await this.eligibility.recordFactsChange(tx, `result:${resultId}`, {
      matchId: match.id,
      reason: 'Verified match result published',
    });
    await this.notices(tx, eventId, 'result.verified', resultId, match.id);
  }

  async gameFinish(id: string, event: GameFinish, publisherId: string) {
    const { outcome, scores: reported = null, detail = null } = event;
    if (detail && JSON.stringify(detail).length > 4000)
      throw new BadRequestException('Keep game detail under 4000 characters');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([event.teams, reported, detail, outcome]))
      .digest('hex');
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [prior] = await tx
        .select()
        .from(s.auditEvents)
        .where(
          and(
            eq(s.auditEvents.resourceId, id),
            eq(s.auditEvents.requestId, event.eventId),
            eq(s.auditEvents.action, 'game.finish'),
          ),
        );
      if (prior) {
        if (prior.after?.fingerprint !== fingerprint)
          throw new ConflictException(
            'Event ID already has a different result',
          );
        return { status: prior.after.status, resultId: prior.after.resultId };
      }
      const c = await this.context(tx, id);
      if (
        !c.match.startedAt ||
        !['in_progress', 'awaiting_results'].includes(c.match.state) ||
        c.stage.state === 'paused' ||
        c.stage.state === 'cancelled' ||
        c.rule.format !== 'single_elimination' ||
        ['cancelled', 'archived', 'completed'].includes(c.event.state)
      )
        throw new ConflictException('An active knockout match is required');
      const slots = await tx
        .select({
          id: s.matchParticipants.id,
          team: s.entries.teamId,
          position: s.matchParticipants.position,
        })
        .from(s.matchParticipants)
        .innerJoin(s.entries, eq(s.entries.id, s.matchParticipants.entryId))
        .where(
          and(
            eq(s.matchParticipants.matchId, id),
            isNull(s.entries.releasedAt),
          ),
        )
        .orderBy(s.matchParticipants.position);
      if (
        slots.length !== 2 ||
        slots.some(
          (slot, i) => slot.position !== i + 1 || slot.team !== event.teams[i],
        )
      )
        throw new ConflictException('Teams do not match the published fixture');
      if (
        (
          await tx
            .select({ id: s.resultRevisions.id })
            .from(s.resultRevisions)
            .where(eq(s.resultRevisions.matchId, id))
            .limit(1)
        ).length
      )
        throw new ConflictException('Fixture already has a result');
      if (
        (
          await tx
            .select({ id: s.disputes.id })
            .from(s.disputes)
            .where(
              and(
                inArray(s.disputes.matchId, await this.feeders(tx, id)),
                inArray(s.disputes.state, [
                  'open',
                  'under_review',
                  'escalated',
                ]),
              ),
            )
            .limit(1)
        ).length
      )
        throw new ConflictException(
          'A review affects this fixture; retry after it resolves',
        );
      let resultId: string | null = null;
      if (outcome !== 'draw') {
        const now = new Date();
        const [revision] = await tx
          .insert(s.resultRevisions)
          .values({
            matchId: id,
            tournamentId: c.event.id,
            ruleVersionId: c.rule.id,
            revision: 1,
            state: 'verified',
            enteredBy: publisherId,
            verifiedBy: publisherId,
            verifiedAt: now,
            observationBasis: 'game_event',
            reason: 'Authenticated game finish',
          })
          .returning();
        resultId = revision.id;
        const scores = validateScores(
          slots.map((slot) => slot.id),
          slots.map((slot, i) => {
            const won = (outcome === 'first') === (i === 0);
            return {
              participantId: slot.id,
              placement: won ? 1 : 2,
              outcome: won ? 'win' : 'loss',
              score: reported?.[i].toFixed(6),
            };
          }),
          c.rule.format,
          [],
        );
        await tx.insert(s.resultScores).values(
          scores.map((score) => ({
            ...score,
            resultRevisionId: revision.id,
            matchId: id,
            metrics: detail ? { detail } : {},
          })),
        );
        const [match] = await tx
          .update(s.matches)
          .set({
            state: 'completed',
            endedAt: c.match.endedAt ?? now,
            version: c.match.version + 1,
          })
          .where(eq(s.matches.id, id))
          .returning();
        await this.afterPublication(
          tx,
          { userId: publisherId, capabilities: new Set(), system: true },
          c.event.id,
          match,
          revision.id,
        );
      }
      const status = outcome === 'draw' ? 'replay_required' : 'published';
      await tx.insert(s.auditEvents).values({
        actorKind: 'system',
        tournamentId: c.event.id,
        action: 'game.finish',
        resourceType: 'match',
        resourceId: id,
        requestId: event.eventId,
        reason: 'Authenticated game finish',
        after: {
          status,
          resultId,
          fingerprint,
          outcome,
          teams: event.teams,
          scores: reported,
          detail,
          publisherId,
        },
      });
      return { status, resultId };
    });
  }
  // The fixture and every match that feeds it a participant, transitively.
  private async feeders(tx: Tx, id: string) {
    const { rows } = await tx.execute<{ id: string }>(
      sql`with recursive f(id) as (select ${id}::uuid union select d.source_match_id from draw_slots d join f on d.match_id=f.id where d.source_match_id is not null) select id from f`,
    );
    return rows.map((r) => r.id);
  }
  async validateRevision(tx: Tx, r: typeof s.resultRevisions.$inferSelect) {
    const [rule] = await tx
      .select()
      .from(s.ruleVersions)
      .where(eq(s.ruleVersions.id, r.ruleVersionId));
    const participants = await tx
      .select()
      .from(s.matchParticipants)
      .where(eq(s.matchParticipants.matchId, r.matchId));
    const input = await tx
      .select()
      .from(s.resultScores)
      .where(eq(s.resultScores.resultRevisionId, r.id));
    const material = await tx
      .select()
      .from(s.auditMaterials)
      .where(eq(s.auditMaterials.resultRevisionId, r.id));
    if (!material.some((m) => (m.writtenObservation?.trim().length ?? 0) >= 8))
      throw new ConflictException('Written staff observation is required');
    try {
      const calculated = validateScores(
        participants.map((p) => p.id),
        input.map((x) => ({
          participantId: x.participantId,
          placement: x.placement ?? 0,
          score: x.score ?? '0',
          outcome: x.outcome,
        })),
        rule.format,
        rule.rules.placementPoints as number[],
      );
      for (const score of calculated)
        await tx
          .update(s.resultScores)
          .set({ points: score.points })
          .where(
            and(
              eq(s.resultScores.resultRevisionId, r.id),
              eq(s.resultScores.participantId, score.participantId),
            ),
          );
    } catch (e) {
      throw new BadRequestException(
        e instanceof Error ? e.message : 'Invalid result',
      );
    }
  }
  // Called only inside a locked result/correction transaction. No draft is a source.
  async rebuild(tx: Tx, a: Actor, eventId: string) {
    const [event] = await tx
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, eventId));
    const stages = await tx
      .select()
      .from(s.stages)
      .where(
        and(
          eq(s.stages.tournamentId, eventId),
          sql`${s.stages.state}<>'cancelled'`,
        ),
      );
    if (stages.some((st) => st.state === 'paused'))
      throw new ConflictException('Resolve paused stages before progression');
    const allMatches = await tx
      .select()
      .from(s.matches)
      .where(
        and(
          eq(s.matches.tournamentId, eventId),
          sql`${s.matches.state}<>'cancelled'`,
        ),
      )
      .orderBy(s.matches.ordinal);
    const revisions = await tx
      .select()
      .from(s.resultRevisions)
      .where(
        and(
          eq(s.resultRevisions.tournamentId, eventId),
          eq(s.resultRevisions.state, 'verified'),
        ),
      );
    const revisionMap = new Map(revisions.map((r) => [r.matchId, r]));
    const scores = revisions.length
      ? (
          await tx.execute<{
            matchId: string;
            entryId: string;
            placement: number;
            points: string;
            outcome: string;
          }>(
            sql`select rs.match_id as "matchId",mp.entry_id as "entryId",rs.placement,rs.points,rs.outcome from result_scores rs join result_revisions rr on rr.id=rs.result_revision_id join match_participants mp on mp.id=rs.participant_id where rr.tournament_id=${eventId} and rr.state='verified' and exists(select 1 from matches m where m.id=rr.match_id and m.state<>'cancelled')`,
          )
        ).rows
      : [];
    const entrants = await tx
      .select()
      .from(s.entries)
      .where(eq(s.entries.tournamentId, eventId));
    const stats = new Map<string, StandingStat>(
      entrants.map((e) => [
        e.id,
        {
          entry: e,
          played: 0,
          wins: 0,
          losses: 0,
          points: 0n,
          round: 0,
          rank: 0,
          state: e.releasedAt ? 'withdrawn' : 'pending',
        },
      ]),
    );
    for (const row of scores) {
      const st = stats.get(row.entryId)!;
      if (revisionMap.get(row.matchId)?.observationBasis === 'staff_bye')
        continue;
      const match = allMatches.find((m) => m.id === row.matchId);
      if (match?.startedAt && match.endedAt) {
        st.played++;
        st.wins += row.outcome === 'win' ? 1 : 0;
        st.losses += ['loss', 'forfeit'].includes(row.outcome) ? 1 : 0;
      }
      st.points += units(row.points ?? '0');
    }
    let allResolved = true;
    for (const stage of stages) {
      const [rule] = await tx
        .select()
        .from(s.ruleVersions)
        .where(eq(s.ruleVersions.id, stage.ruleVersionId));
      const [draw] = await tx
        .select()
        .from(s.drawRevisions)
        .where(
          and(
            eq(s.drawRevisions.stageId, stage.id),
            isNull(s.drawRevisions.supersededAt),
            sql`${s.drawRevisions.publishedAt} is not null`,
          ),
        );
      if (!draw) {
        allResolved = false;
        continue;
      }
      const slots = await tx
        .select()
        .from(s.drawSlots)
        .where(eq(s.drawSlots.drawRevisionId, draw.id));
      const plan = stage.configuration.plan as {
        ordinal: number;
        round: number;
        heat: number;
      }[];
      const length = Number(rule.rules.matchesPerStage ?? 1);
      const tieMap = {
        ...((stage.configuration.tiebreaks as
          Record<string, string[]> | undefined) ?? {}),
      };
      const tieIds = new Set(Object.values(tieMap).flat());
      const matches = allMatches.filter(
        (m) => m.stageId === stage.id && !tieIds.has(m.id),
      );
      const grouped = new Map<string, typeof matches>();
      for (const match of matches) {
        const item = plan?.find((p) => p.ordinal === match.ordinal);
        if (!item)
          throw new ConflictException(
            'Published series plan is missing; repair the recorded draw before progression',
          );
        const key = `${item.round}:${item.heat}`;
        grouped.set(key, [...(grouped.get(key) ?? []), match]);
      }
      // Cancellation does not remove a required series from the published format.
      // Replays share its round/heat; an unreplaced cancelled game keeps the final pending.
      for (const item of plan)
        if (!grouped.has(`${item.round}:${item.heat}`)) allResolved = false;
      for (const series of [...grouped.values()].sort((x, y) => {
        const a = plan.find((p) => p.ordinal === x[0].ordinal)!,
          b = plan.find((p) => p.ordinal === y[0].ordinal)!;
        return a.round - b.round || a.heat - b.heat;
      })) {
        series.sort((x, y) => x.ordinal - y.ordinal);
        if (series.length !== length) {
          allResolved = false;
          continue;
        }
        const anchor = series.at(-1)!;
        if (series.some((m) => !revisionMap.has(m.id))) {
          allResolved = false;
          continue;
        }
        const rows = scores.filter((sc) =>
          series.some((m) => m.id === sc.matchId),
        );
        const totals = new Map<string, bigint>();
        for (const sc of rows)
          totals.set(
            sc.entryId,
            (totals.get(sc.entryId) ?? 0n) + units(sc.points),
          );
        const unavailable = (id: string) =>
          !!stats.get(id)?.entry.releasedAt ||
          rows.some((r) => r.entryId === id && r.outcome === 'disqualified');
        const ranked = [...totals].sort(
          (x, y) =>
            Number(unavailable(x[0])) - Number(unavailable(y[0])) ||
            (x[1] === y[1] ? x[0].localeCompare(y[0]) : x[1] > y[1] ? -1 : 1),
        );
        const ties = tieMap[anchor.id] ?? [];
        const usedTieResults: string[] = [];
        let unresolved = false;
        for (let p = 0; p < ranked.length;) {
          let end = p + 1;
          while (
            end < ranked.length &&
            ranked[end][1] === ranked[p][1] &&
            unavailable(ranked[end][0]) === unavailable(ranked[p][0])
          )
            end++;
          if (end - p > 1 && !unavailable(ranked[p][0])) {
            const tied = ranked.slice(p, end).map((x) => x[0]);
            const tie = ties
              .map((id) => ({
                id,
                rows: scores.filter((sc) => sc.matchId === id),
              }))
              .find(
                (t) =>
                  revisionMap.has(t.id) &&
                  t.rows.length === tied.length &&
                  t.rows.every((sc) => tied.includes(sc.entryId)),
              );
            if (tie) {
              usedTieResults.push(revisionMap.get(tie.id)!.id);
              const ordered = [...tie.rows]
                .sort((x, y) => x.placement - y.placement)
                .map((sc) => [sc.entryId, ranked[p][1]] as [string, bigint]);
              ranked.splice(p, end - p, ...ordered);
            } else {
              unresolved = true;
              allResolved = false;
              const existing = ties.some((id) => !revisionMap.has(id));
              if (!existing) {
                const [extra] = await tx
                  .insert(s.matches)
                  .values({
                    tournamentId: eventId,
                    stageId: stage.id,
                    ordinal:
                      Math.max(
                        ...allMatches
                          .filter((m) => m.stageId === stage.id)
                          .map((m) => m.ordinal),
                      ) + 1,
                    state: 'scheduled',
                  })
                  .returning();
                allMatches.push(extra);
                ties.push(extra.id);
                tieMap[anchor.id] = ties;
                for (let position = 0; position < tied.length; position++) {
                  await tx.insert(s.drawSlots).values({
                    drawRevisionId: draw.id,
                    stageId: stage.id,
                    tournamentId: eventId,
                    matchId: extra.id,
                    position: position + 1,
                    entryId: tied[position],
                  });
                  await this.participant(
                    tx,
                    extra,
                    tied[position],
                    position + 1,
                    rule.lineupSize,
                  );
                }
                await this.audit(
                  tx,
                  a,
                  eventId,
                  extra.id,
                  'tiebreak_required',
                  'An additional staff-audited match resolves tied aggregate points',
                  { sourceMatchId: anchor.id, entries: tied },
                );
                await tx
                  .update(s.stages)
                  .set({
                    configuration: {
                      ...stage.configuration,
                      tiebreaks: tieMap,
                    },
                    version: stage.version + 1,
                  })
                  .where(eq(s.stages.id, stage.id));
              }
            }
          }
          p = end;
        }
        if (unresolved) continue;
        const destinations = slots.filter(
          (sl) => sl.sourceMatchId === anchor.id,
        );
        const downstream = destinations.filter((sl) =>
          allMatches.some((m) => m.id === sl.matchId),
        );
        const round =
          plan?.find((p) => p.ordinal === anchor.ordinal)?.round ?? 1;
        const source = revisionMap.get(anchor.id)!;
        const basisResults = [
          ...series.map((m) => revisionMap.get(m.id)!.id),
          ...usedTieResults,
        ].sort();
        const basisHash = createHash('sha256')
          .update(JSON.stringify(basisResults))
          .digest('hex');
        for (let index = 0; index < ranked.length; index++) {
          const entryId = ranked[index][0],
            st = stats.get(entryId)!;
          st.round = Math.max(st.round, round);
          st.rank = index + 1;
          st.state = st.entry.releasedAt
            ? 'withdrawn'
            : rows.some(
                  (r) => r.entryId === entryId && r.outcome === 'disqualified',
                )
              ? 'disqualified'
              : destinations.some((sl) => sl.sourcePlacement === index + 1) ||
                  (!destinations.length && index === 0)
                ? 'qualified'
                : 'eliminated';
          const effectKey = `progress:${source.id}:${basisHash}:${entryId}`;
          const [progression] = await tx
            .insert(s.progressionEvents)
            .values({
              tournamentId: eventId,
              sourceResultId: source.id,
              entryId,
              state: st.state,
              effectKey,
              reason: 'Verified series results under frozen published rules',
              createdAt: new Date(Date.now() + round),
            })
            .onConflictDoNothing()
            .returning();
          if (progression) {
            await tx
              .update(s.progressionEvents)
              .set({ supersededAt: new Date() })
              .where(
                and(
                  eq(s.progressionEvents.sourceResultId, source.id),
                  eq(s.progressionEvents.entryId, entryId),
                  isNull(s.progressionEvents.supersededAt),
                  sql`${s.progressionEvents.effectKey}<>${effectKey}`,
                ),
              );
            await this.audit(
              tx,
              a,
              eventId,
              progression.id,
              'progression_published',
              'Verified series and any audited tiebreak determine qualification',
              {
                matchId: anchor.id,
                entryId,
                state: st.state,
                basisHash,
                resultIds: basisResults,
              },
            );
            const recipients = (
              await tx.execute<{ id: string }>(
                sql`select owner_id as id from teams where id=${st.entry.teamId} union select tm.user_id as id from team_members tm where tm.team_id=${st.entry.teamId} and tm.left_at is null`,
              )
            ).rows;
            for (const person of recipients)
              await tx
                .insert(s.notifications)
                .values({
                  userId: person.id,
                  gameId: event.gameId,
                  teamId: st.entry.teamId,
                  tournamentId: eventId,
                  type: `competition.${st.state}`,
                  payload: { matchId: anchor.id },
                  essential: true,
                  dedupeKey: `progression:${progression.id}`,
                })
                .onConflictDoNothing();
          }
        }
        for (const slot of downstream) {
          const entryId = ranked[slot.sourcePlacement! - 1]?.[0];
          const match = allMatches.find((m) => m.id === slot.matchId)!;
          if (entryId && !unavailable(entryId))
            await this.participant(
              tx,
              match,
              entryId,
              slot.position,
              rule.lineupSize,
            );
        }
      }
    }
    const [last] = await tx
      .select()
      .from(s.standingSnapshots)
      .where(eq(s.standingSnapshots.tournamentId, eventId))
      .orderBy(desc(s.standingSnapshots.revision))
      .limit(1);
    await tx
      .update(s.standingSnapshots)
      .set({ supersededAt: new Date() })
      .where(
        and(
          eq(s.standingSnapshots.tournamentId, eventId),
          isNull(s.standingSnapshots.supersededAt),
        ),
      );
    if (!revisions.length) return;
    const [snapshot] = await tx
      .insert(s.standingSnapshots)
      .values({
        tournamentId: eventId,
        ruleVersionId: revisions[0].ruleVersionId,
        revision: (last?.revision ?? 0) + 1,
        final: allResolved,
        createdBy: a.userId,
        publishedAt: new Date(),
      })
      .returning();
    await tx.insert(s.standingSources).values(
      revisions.map((r) => ({
        snapshotId: snapshot.id,
        tournamentId: eventId,
        resultRevisionId: r.id,
      })),
    );
    // Parallel eliminations share a placement. An ID is a display order, never a sporting tie-break.
    const ranking = [...stats.values()].sort(
      (x, y) =>
        y.round - x.round ||
        x.rank - y.rank ||
        x.entry.id.localeCompare(y.entry.id),
    );
    let position = 1;
    await tx.insert(s.standingRows).values(
      ranking.map((st, index) => {
        const previous = ranking[index - 1];
        if (
          previous &&
          (previous.round !== st.round || previous.rank !== st.rank)
        )
          position = index + 1;
        return {
          snapshotId: snapshot.id,
          tournamentId: eventId,
          entryId: st.entry.id,
          position,
          played: st.played,
          wins: st.wins,
          losses: st.losses,
          points: decimal(st.points),
          progression: st.state,
          tiebreakValues: {
            round: st.round,
            placement: st.rank,
            sharedPlacement: !!previous && position !== index + 1,
          },
        };
      }),
    );
    for (const st of stats.values())
      await tx
        .update(s.entries)
        .set({ progression: st.state })
        .where(eq(s.entries.id, st.entry.id));
    if (allResolved) {
      await tx
        .update(s.tournaments)
        .set({
          state: 'completed',
          closedAt: new Date(),
          version: event.version + 1,
        })
        .where(eq(s.tournaments.id, eventId));
      for (const stage of stages)
        await tx
          .update(s.stages)
          .set({ state: 'completed', version: stage.version + 1 })
          .where(eq(s.stages.id, stage.id));
      if (event.seasonId) {
        const others = await tx
          .select({ id: s.tournaments.id })
          .from(s.tournaments)
          .where(
            and(
              eq(s.tournaments.seasonId, event.seasonId),
              sql`${s.tournaments.state} not in ('completed','archived','cancelled')`,
            ),
          );
        if (!others.length)
          await tx
            .update(s.seasons)
            .set({ archivedAt: new Date() })
            .where(eq(s.seasons.id, event.seasonId));
      }
      await this.notices(tx, eventId, 'season.completed', snapshot.id);
    }
  }
  async replayDescendants(
    tx: Tx,
    a: Principal,
    eventId: string,
    ids: string[],
    reason: string,
  ) {
    const map = new Map<string, string>();
    const stageRecords = await tx
      .select()
      .from(s.stages)
      .where(eq(s.stages.tournamentId, eventId));
    const supplemental = new Set(
      stageRecords.flatMap((st) =>
        Object.values(
          (st.configuration.tiebreaks as
            Record<string, string[]> | undefined) ?? {},
        ).flat(),
      ),
    );
    const originals = ids.length
      ? await tx
          .select()
          .from(s.matches)
          .where(inArray(s.matches.id, ids))
          .orderBy(s.matches.ordinal)
      : [];
    for (const original of originals) {
      const [stage] = await tx
        .select()
        .from(s.stages)
        .where(eq(s.stages.id, original.stageId));
      if (supplemental.has(original.id)) {
        await tx
          .update(s.resultRevisions)
          .set({
            state: 'superseded',
            version: sql`${s.resultRevisions.version}+1`,
          })
          .where(
            and(
              eq(s.resultRevisions.matchId, original.id),
              eq(s.resultRevisions.state, 'verified'),
            ),
          );
        await tx
          .update(s.resultRevisions)
          .set({
            state: 'rejected',
            version: sql`${s.resultRevisions.version}+1`,
          })
          .where(
            and(
              eq(s.resultRevisions.matchId, original.id),
              sql`${s.resultRevisions.state} in ('draft','submitted')`,
            ),
          );
        await tx
          .update(s.matches)
          .set({
            state: 'cancelled',
            cancellationReason: reason,
            version: original.version + 1,
          })
          .where(eq(s.matches.id, original.id));
        const ties =
          (stage.configuration.tiebreaks as
            Record<string, string[]> | undefined) ?? {};
        await tx
          .update(s.stages)
          .set({
            configuration: {
              ...stage.configuration,
              tiebreaks: Object.fromEntries(
                Object.entries(ties).map(([key, value]) => [
                  key,
                  value.filter((id) => id !== original.id),
                ]),
              ),
            },
            version: stage.version + 1,
          })
          .where(eq(s.stages.id, stage.id));
        await this.audit(
          tx,
          a,
          eventId,
          original.id,
          'tiebreak_voided',
          reason,
          { previousState: original.state },
        );
        continue;
      }
      const [rule] = await tx
        .select()
        .from(s.ruleVersions)
        .where(eq(s.ruleVersions.id, stage.ruleVersionId));
      const [last] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.stageId, stage.id))
        .orderBy(desc(s.matches.ordinal))
        .limit(1);
      const [replacement] = await tx
        .insert(s.matches)
        .values({
          stageId: stage.id,
          tournamentId: eventId,
          ordinal: last.ordinal + 1,
        })
        .returning();
      map.set(original.id, replacement.id);
      await copyGameSource(tx, original.id, replacement.id);
      const slots = await tx
        .select()
        .from(s.drawSlots)
        .where(eq(s.drawSlots.matchId, original.id));
      for (const slot of slots) {
        await tx.insert(s.drawSlots).values({
          ...slot,
          id: randomUUID(),
          matchId: replacement.id,
          sourceMatchId: slot.sourceMatchId
            ? (map.get(slot.sourceMatchId) ?? slot.sourceMatchId)
            : null,
        });
        if (slot.entryId)
          await this.participant(
            tx,
            replacement,
            slot.entryId,
            slot.position,
            rule.lineupSize,
          );
      }
      const plan = stage.configuration.plan as {
        ordinal: number;
        round: number;
        heat: number;
      }[];
      const previous = plan?.find((p) => p.ordinal === original.ordinal);
      const ties = stage.configuration.tiebreaks as
        Record<string, string[]> | undefined;
      await tx
        .update(s.stages)
        .set({
          configuration: {
            ...stage.configuration,
            plan: [
              ...(plan ?? []),
              {
                ordinal: replacement.ordinal,
                round: previous?.round ?? 1,
                heat: previous?.heat ?? 1,
              },
            ],
            tiebreaks: Object.fromEntries(
              Object.entries(ties ?? {})
                .filter(([key]) => !ids.includes(key))
                .map(([key, value]) => [
                  key,
                  value.filter((id) => !ids.includes(id)),
                ]),
            ),
          },
          version: stage.version + 1,
        })
        .where(eq(s.stages.id, stage.id));
      await tx
        .update(s.resultRevisions)
        .set({
          state: 'superseded',
          version: sql`${s.resultRevisions.version}+1`,
        })
        .where(
          and(
            eq(s.resultRevisions.matchId, original.id),
            eq(s.resultRevisions.state, 'verified'),
          ),
        );
      await tx
        .update(s.resultRevisions)
        .set({
          state: 'rejected',
          version: sql`${s.resultRevisions.version}+1`,
        })
        .where(
          and(
            eq(s.resultRevisions.matchId, original.id),
            sql`${s.resultRevisions.state} in ('draft','submitted')`,
          ),
        );
      await tx
        .update(s.matches)
        .set({
          state: 'cancelled',
          cancellationReason: reason,
          version: original.version + 1,
        })
        .where(eq(s.matches.id, original.id));
      await this.audit(tx, a, eventId, original.id, 'replay_ordered', reason, {
        replacementId: replacement.id,
        previousState: original.state,
      });
    }
    return Object.fromEntries(map);
  }
  private async participant(
    tx: Tx,
    match: typeof s.matches.$inferSelect,
    entryId: string,
    position: number,
    lineup: number,
  ) {
    const [existing] = await tx
      .select()
      .from(s.matchParticipants)
      .where(
        and(
          eq(s.matchParticipants.matchId, match.id),
          eq(s.matchParticipants.position, position),
        ),
      );
    if (existing) {
      if (existing.entryId !== entryId)
        throw new ConflictException(
          'A downstream participant changed; use a reviewed correction',
        );
      return;
    }
    if (match.startedAt)
      throw new ConflictException('Cannot populate a started match');
    const [roster] = await tx
      .select()
      .from(s.rosterSnapshots)
      .where(eq(s.rosterSnapshots.entryId, entryId))
      .orderBy(desc(s.rosterSnapshots.revision))
      .limit(1);
    if (!roster?.lockedAt)
      throw new ConflictException(
        'A locked roster is required for qualification',
      );
    const [p] = await tx
      .insert(s.matchParticipants)
      .values({
        matchId: match.id,
        tournamentId: match.tournamentId,
        entryId,
        rosterId: roster.id,
        position,
      })
      .returning();
    const players = await tx
      .select()
      .from(s.rosterPlayers)
      .where(eq(s.rosterPlayers.rosterId, roster.id))
      .orderBy(s.rosterPlayers.substitute, s.rosterPlayers.id);
    if (players.length < lineup)
      throw new ConflictException(
        'The qualifying roster cannot field a lineup',
      );
    await tx.insert(s.matchLineups).values(
      players.slice(0, lineup).map((rp) => ({
        participantId: p.id,
        rosterId: roster.id,
        rosterPlayerId: rp.id,
      })),
    );
  }
}
