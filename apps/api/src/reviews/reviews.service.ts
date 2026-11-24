import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, desc, sql, inArray } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import * as s from '../../lib/db/schema';
import { DatabaseService } from '../../lib/db/database.service';
import { AccessService } from '../access/access.service';
import { GovernanceService } from '../admin/governance.service';
import {
  EligibilityService,
  type EligibilityTx as Tx,
} from '../eligibility/eligibility.service';
import { STAFF_LOCK } from '../admin/staff.service';
import type { Principal } from '../common/principal';
export type CorrectionScore = {
  participantId: string;
  placement?: number;
  score?: string;
  points?: string;
  outcome: string;
};
@Injectable()
export class ReviewsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly governance: GovernanceService,
    private readonly eligibility: EligibilityService,
  ) {}
  private reason(v: string) {
    if (v.trim().length < 8 || v.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return v.trim();
  }
  private async log(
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
      action: `review.${action}`,
      resourceType: 'dispute',
      resourceId: id,
      requestId: randomUUID(),
      reason,
      after: data,
    });
  }
  private async lock(tx: Tx, matchId: string) {
    const [lookup] = await tx
      .select()
      .from(s.matches)
      .where(eq(s.matches.id, matchId));
    if (!lookup) throw new NotFoundException('Match not found');
    const [event] = await tx
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, lookup.tournamentId));
    await this.eligibility.lockGame(tx, event.gameId);
    const [match] = await tx
      .select()
      .from(s.matches)
      .where(eq(s.matches.id, matchId))
      .for('update');
    return { match, event };
  }
  private async notice(tx: Tx, matchId: string, type: string, id: string) {
    const users = await tx.execute<{
      id: string;
      gameId: string;
      tournamentId: string;
    }>(
      sql`select distinct t.owner_id as id,e.game_id as "gameId",e.tournament_id as "tournamentId" from match_participants mp join entries e on e.id=mp.entry_id join teams t on t.id=e.team_id where mp.match_id=${matchId} union select ms.user_id as id,t.game_id as "gameId",m.tournament_id as "tournamentId" from match_staff ms join matches m on m.id=ms.match_id join tournaments t on t.id=m.tournament_id where ms.match_id=${matchId} and ms.revoked_at is null`,
    );
    for (const user of users.rows)
      await tx.insert(s.notifications).values({
        userId: user.id,
        gameId: user.gameId,
        tournamentId: user.tournamentId,
        type,
        payload: { caseId: id, matchId },
        essential: true,
        dedupeKey: randomUUID(),
      });
  }
  async appeal(
    a: Principal,
    i: { matchId: string; teamId?: string; reason: string },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.session(a, false, tx);
      const { match, event } = await this.lock(tx, i.matchId);
      const [result] = await tx
        .select()
        .from(s.resultRevisions)
        .where(
          and(
            eq(s.resultRevisions.matchId, match.id),
            eq(s.resultRevisions.state, 'verified'),
          ),
        );
      if (!result?.verifiedAt)
        throw new ConflictException(
          'Only a published verified result can be appealed',
        );
      const [rules] = await tx
        .select()
        .from(s.ruleVersions)
        .where(eq(s.ruleVersions.id, result.ruleVersionId));
      const grace = Number(rules.rules.appealMinutes ?? 30);
      if (!Number.isInteger(grace) || grace < 1)
        throw new ConflictException('Published appeal policy needs review');
      const now = new Date();
      const deadline = new Date(+result.verifiedAt + grace * 60000);
      if (i.teamId) {
        await this.access.resource(
          a,
          'team:manage',
          { type: 'team', id: i.teamId },
          tx,
        );
        const involved = await tx.execute(
          sql`select 1 from match_participants p join entries e on e.id=p.entry_id where p.match_id=${match.id} and e.team_id=${i.teamId}`,
        );
        if (!involved.rows.length)
          throw new ForbiddenException('This team did not participate');
        if (now >= deadline)
          throw new ConflictException('The appeal window has closed');
      } else
        await this.governance.matchPermission(
          a,
          match.id,
          'resolve_dispute',
          tx,
        );
      const existing = await tx
        .select()
        .from(s.disputes)
        .where(
          and(
            eq(s.disputes.matchId, match.id),
            i.teamId
              ? eq(s.disputes.teamId, i.teamId)
              : eq(s.disputes.raisedBy, a.userId),
            sql`${s.disputes.state} in ('open','under_review','escalated')`,
          ),
        );
      if (existing.length)
        throw new ConflictException('An active review already exists');
      const [review] = await tx
        .insert(s.disputes)
        .values({
          matchId: match.id,
          tournamentId: event.id,
          resultRevisionId: result.id,
          raisedBy: a.userId,
          teamId: i.teamId,
          reason: this.reason(i.reason),
          deadlineAt: deadline,
        })
        .returning();
      await this.log(tx, a, review.id, 'opened', i.reason, {
        resultId: result.id,
        deadlineAt: deadline.toISOString(),
        staffReview: !i.teamId,
      });
      await this.notice(tx, match.id, 'review.opened', review.id);
      return review;
    });
  }
  private async impact(tx: Tx, review: typeof s.disputes.$inferSelect) {
    if (!review.resultRevisionId)
      throw new ConflictException(
        'Review has no verified source; repair its historical reference first',
      );
    const [match] = await tx
      .select()
      .from(s.matches)
      .where(eq(s.matches.id, review.matchId));
    const descendants = (
      await tx.execute<{
        id: string;
        state: string;
        version: number;
        startedAt: string | null;
      }>(
        sql`with recursive affected(id) as (select match_id from draw_slots where source_match_id=${match.id} union select ds.match_id from draw_slots ds join affected a on a.id=ds.source_match_id) select m.id,m.state,m.version,m.started_at as "startedAt" from matches m join affected a on a.id=m.id order by m.id`,
      )
    ).rows;
    const standings = (
      await tx.execute(
        sql`select ss.id,ss.revision,ss.final,ss.superseded_at as "supersededAt" from standing_snapshots ss join standing_sources src on src.snapshot_id=ss.id where src.result_revision_id=${review.resultRevisionId} order by ss.id`,
      )
    ).rows;
    const progression = await tx
      .select({
        id: s.progressionEvents.id,
        entryId: s.progressionEvents.entryId,
        state: s.progressionEvents.state,
        supersededAt: s.progressionEvents.supersededAt,
      })
      .from(s.progressionEvents)
      .where(eq(s.progressionEvents.sourceResultId, review.resultRevisionId))
      .orderBy(s.progressionEvents.id);
    const awards = (
      await tx.execute(
        sql`select a.id,a.revoked_at as "revokedAt",p.transaction_hash as "transactionHash" from achievements a left join publication_attempts p on p.achievement_id=a.id where a.basis_snapshot_id in (select snapshot_id from standing_sources where result_revision_id=${review.resultRevisionId}) order by a.id,p.id`,
      )
    ).rows;
    const result = await tx
      .select({
        id: s.resultRevisions.id,
        revision: s.resultRevisions.revision,
        state: s.resultRevisions.state,
        version: s.resultRevisions.version,
      })
      .from(s.resultRevisions)
      .where(eq(s.resultRevisions.matchId, match.id))
      .orderBy(s.resultRevisions.revision);
    const data = {
      caseId: review.id,
      caseVersion: review.version,
      match: { id: match.id, state: match.state, version: match.version },
      result,
      descendants,
      standings,
      progression,
      awards,
    };
    return {
      ...data,
      fingerprint: createHash('sha256')
        .update(JSON.stringify(data))
        .digest('hex'),
      requiresExplicitRuling: descendants.some((m) => m.startedAt),
      publicationBlocked:
        'P13/P14 verification and deterministic standings/progression rebuild integration is required before applying corrected official outcomes',
    };
  }
  async preview(a: Principal, id: string) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [review] = await tx
        .select()
        .from(s.disputes)
        .where(eq(s.disputes.id, id));
      if (!review) throw new NotFoundException('Review not found');
      await this.governance.matchPermission(
        a,
        review.matchId,
        'resolve_dispute',
        tx,
      );
      await this.lock(tx, review.matchId);
      return this.impact(tx, review);
    });
  }
  async list(a: Principal, matchId: string) {
    await this.access.session(a, false);
    let staff = false;
    try {
      await this.governance.matchPermission(a, matchId, 'resolve_dispute');
      staff = true;
    } catch {
      /* Own team cases only. */
    }
    let auditor = false;
    try {
      await this.governance.matchPermission(a, matchId, 'audit');
      auditor = true;
    } catch {
      /* No auditor access. */
    }
    const [session] = await this.database.db
      .select()
      .from(s.authSessions)
      .where(eq(s.authSessions.id, a.sessionId!));
    const viewExpiresAt =
      staff || auditor
        ? new Date(
            Math.min(
              +session.expiresAt,
              +(session.staffVerifiedUntil ?? session.expiresAt),
            ),
          )
        : session.expiresAt;
    const items = await this.database.db
      .select()
      .from(s.disputes)
      .where(
        and(
          eq(s.disputes.matchId, matchId),
          staff || auditor
            ? undefined
            : sql`(${s.disputes.raisedBy}=${a.userId} or exists(select 1 from teams t where t.id=${s.disputes.teamId} and t.owner_id=${a.userId}) or exists(select 1 from permission_grants p where p.team_id=${s.disputes.teamId} and p.user_id=${a.userId} and p.capability='team:manage' and p.revoked_at is null))`,
        ),
      )
      .orderBy(desc(s.disputes.createdAt))
      .limit(100);
    const rulings = items.length
      ? await this.database.db
          .select({
            disputeId: s.disputeRulings.disputeId,
            revision: s.disputeRulings.revision,
            reason: s.disputeRulings.reason,
            ruling: s.disputeRulings.ruling,
            createdAt: s.disputeRulings.createdAt,
          })
          .from(s.disputeRulings)
          .where(
            inArray(
              s.disputeRulings.disputeId,
              items.map((c) => c.id),
            ),
          )
          .orderBy(s.disputeRulings.revision)
      : [];
    return {
      staff,
      auditor,
      viewExpiresAt,
      items: items.map((c) => ({
        ...c,
        rulings: rulings
          .filter((r) => r.disputeId === c.id)
          .map((r) => ({
            revision: r.revision,
            decision:
              typeof r.ruling.decision === 'string'
                ? r.ruling.decision
                : 'review',
            reason: r.reason,
            createdAt: r.createdAt,
          })),
      })),
    };
  }
  async work(a: Principal, id: string) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [c] = await tx
        .select()
        .from(s.disputes)
        .where(eq(s.disputes.id, id));
      if (!c) throw new NotFoundException('Review not found');
      await this.governance.matchPermission(a, c.matchId, 'audit', tx);
      const participants = (
        await tx.execute(
          sql`select p.id,t.name from match_participants p join entries e on e.id=p.entry_id join teams t on t.id=e.team_id where p.match_id=${c.matchId} order by p.position`,
        )
      ).rows;
      const revisions = await tx
        .select({
          id: s.resultRevisions.id,
          revision: s.resultRevisions.revision,
          state: s.resultRevisions.state,
        })
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.matchId, c.matchId))
        .orderBy(s.resultRevisions.revision);
      return { participants, revisions, sourceResultId: c.resultRevisionId };
    });
  }
  async claim(
    a: Principal,
    i: { id: string; version: number; reason: string },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [c] = await tx
        .select()
        .from(s.disputes)
        .where(eq(s.disputes.id, i.id));
      if (!c) throw new NotFoundException('Review not found');
      await this.governance.matchPermission(
        a,
        c.matchId,
        'resolve_dispute',
        tx,
      );
      const { match } = await this.lock(tx, c.matchId);
      if (c.version !== i.version || c.state !== 'open')
        throw new ConflictException('Reload an unclaimed review');
      const collision = await tx
        .select()
        .from(s.disputes)
        .where(
          and(
            eq(s.disputes.tournamentId, c.tournamentId),
            sql`${s.disputes.state} in ('under_review','escalated')`,
          ),
        );
      if (collision.length)
        throw new ConflictException(
          'Resolve the existing competition review before claiming another shared hold',
        );
      const [stage] = await tx
        .select()
        .from(s.stages)
        .where(eq(s.stages.id, match.stageId));
      const impact = await this.impact(tx, c);
      const held = [] as { id: string; previous: string; version: number }[];
      for (const child of impact.descendants) {
        if (
          !child.startedAt &&
          !['completed', 'cancelled'].includes(child.state)
        ) {
          await tx
            .update(s.matches)
            .set({ state: 'under_review', version: child.version + 1 })
            .where(eq(s.matches.id, child.id));
          held.push({
            id: child.id,
            previous: child.state,
            version: child.version + 1,
          });
        }
      }
      await tx
        .update(s.stages)
        .set({ state: 'paused', version: stage.version + 1 })
        .where(eq(s.stages.id, stage.id));
      await tx
        .update(s.matches)
        .set({ state: 'disputed', version: match.version + 1 })
        .where(eq(s.matches.id, match.id));
      const [updated] = await tx
        .update(s.disputes)
        .set({
          state: 'under_review',
          assignedReviewerId: a.userId,
          version: c.version + 1,
        })
        .where(eq(s.disputes.id, c.id))
        .returning();
      await this.log(tx, a, c.id, 'claimed', this.reason(i.reason), {
        sourceState: match.state,
        sourceHeldVersion: match.version + 1,
        stageId: stage.id,
        stageState: stage.state,
        stageHeldVersion: stage.version + 1,
        held,
        impactFingerprint: impact.fingerprint,
      });
      await this.notice(tx, c.matchId, 'review.held', c.id);
      return updated;
    });
  }
  async draftCorrection(
    a: Principal,
    i: {
      id: string;
      version: number;
      sourceResultId: string;
      scores: CorrectionScore[];
      observation: string;
      reason: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [c] = await tx
        .select()
        .from(s.disputes)
        .where(eq(s.disputes.id, i.id));
      if (!c) throw new NotFoundException('Review not found');
      await this.governance.matchPermission(a, c.matchId, 'audit', tx);
      const { match } = await this.lock(tx, c.matchId);
      if (
        !['under_review', 'escalated'].includes(c.state) ||
        c.version !== i.version ||
        c.resultRevisionId !== i.sourceResultId
      )
        throw new ConflictException(
          'Select the current active review and verified source',
        );
      const [source] = await tx
        .select()
        .from(s.resultRevisions)
        .where(
          and(
            eq(s.resultRevisions.id, i.sourceResultId),
            eq(s.resultRevisions.state, 'verified'),
          ),
        );
      if (!source) throw new ConflictException('Verified source changed');
      const participants = await tx
        .select()
        .from(s.matchParticipants)
        .where(eq(s.matchParticipants.matchId, match.id));
      if (
        i.scores.length !== participants.length ||
        new Set(i.scores.map((x) => x.participantId)).size !==
          participants.length ||
        i.scores.some(
          (x) => !participants.some((p) => p.id === x.participantId),
        )
      )
        throw new BadRequestException(
          'Provide exactly one score for each recorded participant',
        );
      const placements = i.scores.flatMap((x) =>
        x.placement === undefined ? [] : [x.placement],
      );
      if (
        new Set(placements).size !== placements.length ||
        placements.some((x) => x < 1 || x > participants.length)
      )
        throw new BadRequestException('Invalid or duplicate placements');
      const [rules] = await tx
        .select()
        .from(s.ruleVersions)
        .where(eq(s.ruleVersions.id, source.ruleVersionId));
      if (
        rules.format === 'placement_heats' &&
        placements.length !== participants.length
      )
        throw new BadRequestException(
          'Every heat participant needs a placement',
        );
      if (i.observation.trim().length < 8 || i.observation.length > 4000)
        throw new BadRequestException('Record the actual observation basis');
      const current = await tx
        .select()
        .from(s.resultRevisions)
        .where(eq(s.resultRevisions.matchId, match.id))
        .orderBy(desc(s.resultRevisions.revision))
        .limit(1);
      if (current[0].state === 'draft' || current[0].state === 'submitted')
        throw new ConflictException(
          'Resolve the existing correction draft first',
        );
      const [result] = await tx
        .insert(s.resultRevisions)
        .values({
          matchId: match.id,
          tournamentId: match.tournamentId,
          ruleVersionId: source.ruleVersionId,
          revision: current[0].revision + 1,
          enteredBy: a.userId,
          observationBasis: 'staff_correction',
          reason: this.reason(i.reason),
        })
        .returning();
      await tx.insert(s.resultScores).values(
        i.scores.map((x) => ({
          ...x,
          resultRevisionId: result.id,
          matchId: match.id,
          metrics: {},
        })),
      );
      await tx.insert(s.auditMaterials).values({
        resultRevisionId: result.id,
        writtenObservation: i.observation.trim(),
        attachedBy: a.userId,
      });
      await this.log(tx, a, c.id, 'correction_drafted', i.reason, {
        sourceResultId: source.id,
        resultId: result.id,
      });
      return {
        resultId: result.id,
        state: 'draft',
        officialSourceUnchanged: true,
        publicationBlocked:
          'P13/P14 verification and rebuild integration is not implemented',
      };
    });
  }
  async discard(
    a: Principal,
    i: { id: string; version: number; resultId: string; reason: string },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [c] = await tx
        .select()
        .from(s.disputes)
        .where(eq(s.disputes.id, i.id));
      if (!c) throw new NotFoundException('Review not found');
      await this.governance.matchPermission(a, c.matchId, 'audit', tx);
      await this.lock(tx, c.matchId);
      if (
        !['under_review', 'escalated'].includes(c.state) ||
        c.version !== i.version
      )
        throw new ConflictException('Reload the active review');
      const [draft] = await tx
        .select()
        .from(s.resultRevisions)
        .where(
          and(
            eq(s.resultRevisions.id, i.resultId),
            eq(s.resultRevisions.matchId, c.matchId),
          ),
        );
      if (
        !draft ||
        draft.state !== 'draft' ||
        draft.observationBasis !== 'staff_correction'
      )
        throw new ConflictException('Select an unpublished correction draft');
      await tx
        .update(s.resultRevisions)
        .set({ state: 'rejected', version: draft.version + 1 })
        .where(eq(s.resultRevisions.id, draft.id));
      await this.log(
        tx,
        a,
        c.id,
        'correction_discarded',
        this.reason(i.reason),
        { resultId: draft.id },
      );
      return { state: 'rejected', officialSourceUnchanged: true };
    });
  }
  async rule(
    a: Principal,
    i: {
      id: string;
      version: number;
      fingerprint: string;
      decision: 'uphold' | 'escalate' | 'correction_required';
      reason: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const [c] = await tx
        .select()
        .from(s.disputes)
        .where(eq(s.disputes.id, i.id));
      if (!c) throw new NotFoundException('Review not found');
      await this.governance.matchPermission(
        a,
        c.matchId,
        'resolve_dispute',
        tx,
      );
      await this.lock(tx, c.matchId);
      if (
        c.assignedReviewerId !== a.userId ||
        c.version !== i.version ||
        !['under_review', 'escalated'].includes(c.state)
      )
        throw new ConflictException('Reload your assigned review');
      const impact = await this.impact(tx, c);
      if (impact.fingerprint !== i.fingerprint)
        throw new ConflictException(
          'Impact changed; preview it again before ruling',
        );
      const [last] = await tx
        .select()
        .from(s.disputeRulings)
        .where(eq(s.disputeRulings.disputeId, c.id))
        .orderBy(desc(s.disputeRulings.revision))
        .limit(1);
      const resolved = i.decision === 'uphold';
      if (resolved) {
        const pending = await tx
          .select()
          .from(s.resultRevisions)
          .where(
            and(
              eq(s.resultRevisions.matchId, c.matchId),
              sql`${s.resultRevisions.state} in ('draft','submitted')`,
            ),
          );
        if (pending.length)
          throw new ConflictException(
            'Resolve correction drafts before upholding the original result',
          );
        const [hold] = await tx
          .select()
          .from(s.auditEvents)
          .where(
            and(
              eq(s.auditEvents.resourceId, c.id),
              eq(s.auditEvents.action, 'review.claimed'),
            ),
          )
          .orderBy(desc(s.auditEvents.createdAt))
          .limit(1);
        const data = hold?.after;
        if (!data)
          throw new ConflictException('Review hold evidence is missing');
        const others = await tx
          .select()
          .from(s.disputes)
          .where(
            and(
              eq(s.disputes.tournamentId, c.tournamentId),
              sql`${s.disputes.id}<>${c.id} and ${s.disputes.state} in ('under_review','escalated')`,
            ),
          );
        if (others.length)
          throw new ConflictException(
            'Resolve overlapping competition reviews before releasing shared holds',
          );
        const held = data.held as {
          id: string;
          previous: typeof s.matches.$inferSelect.state;
          version: number;
        }[];
        for (const child of held) {
          const [m] = await tx
            .select()
            .from(s.matches)
            .where(eq(s.matches.id, child.id));
          if (m.version !== child.version || m.startedAt)
            throw new ConflictException(
              'A held match changed; explicit downstream handling is required',
            );
          await tx
            .update(s.matches)
            .set({ state: child.previous, version: m.version + 1 })
            .where(eq(s.matches.id, m.id));
        }
        const [match] = await tx
          .select()
          .from(s.matches)
          .where(eq(s.matches.id, c.matchId));
        if (match.version !== data.sourceHeldVersion)
          throw new ConflictException(
            'Source match changed; explicit handling is required',
          );
        await tx
          .update(s.matches)
          .set({
            state: data.sourceState as typeof match.state,
            version: match.version + 1,
          })
          .where(eq(s.matches.id, c.matchId));
        const [stage] = await tx
          .select()
          .from(s.stages)
          .where(eq(s.stages.id, data.stageId as string));
        if (stage.version !== data.stageHeldVersion)
          throw new ConflictException(
            'Stage changed; review hold cannot be released blindly',
          );
        await tx
          .update(s.stages)
          .set({ state: data.stageState as string, version: stage.version + 1 })
          .where(eq(s.stages.id, stage.id));
      }
      await tx.insert(s.disputeRulings).values({
        disputeId: c.id,
        revision: (last?.revision ?? 0) + 1,
        ruledBy: a.userId,
        ruling: { decision: i.decision },
        downstreamImpact: impact,
        reason: this.reason(i.reason),
      });
      await tx
        .update(s.disputes)
        .set({
          state: resolved ? 'resolved' : 'escalated',
          version: c.version + 1,
        })
        .where(eq(s.disputes.id, c.id));
      await this.log(tx, a, c.id, 'ruled', i.reason, {
        decision: i.decision,
        impactFingerprint: impact.fingerprint,
      });
      await this.notice(tx, c.matchId, 'review.ruling', c.id);
      return {
        state: resolved ? 'resolved' : 'escalated',
        officialResultUnchanged: true,
        publicationBlocked: resolved ? null : impact.publicationBlocked,
      };
    });
  }
}
