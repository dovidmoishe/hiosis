import { closeFixtureMarkets } from '../markets/close';
import { MatchOpsService } from '../match-ops/match-ops.service';
import { PublicService } from '../public/public.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, desc, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../../lib/db/database.service';
import * as s from '../../lib/db/schema';
import { AccessService } from '../access/access.service';
import {
  EligibilityService,
  type EligibilityTx as Tx,
  validateRequirements,
} from '../eligibility/eligibility.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import { STAFF_LOCK } from '../admin/staff.service';
import type { Principal } from '../common/principal';
export type EventInput = {
  id?: string;
  version?: number;
  gameId: string;
  organisationId?: string;
  seasonId?: string;
  category: 'community' | 'official' | 'publisher';
  name: string;
  description: string;
  capacity: number;
  registrationOpensAt: string;
  registrationClosesAt: string;
  participantLockAt: string;
  startsAt: string;
  policyId: string;
  format: string;
  rosterMin: number;
  rosterMax: number;
  lineupSize: number;
  rules: Record<string, unknown>;
  reason: string;
};
function limit(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

@Injectable()
export class CompetitionsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly operations: MatchOpsService,
    private readonly publicViews: PublicService,
    private readonly access: AccessService,
    private readonly eligibility: EligibilityService,
    private readonly catalogue: CatalogueService,
  ) {}
  private reason(value: string) {
    if (value.trim().length < 8 || value.length > 500)
      throw new BadRequestException('Provide a reason of 8 to 500 characters');
    return value.trim();
  }
  private async platform(a: Principal, tx: Tx) {
    await this.access.session(a, true, tx);
    const r = await tx.execute(
      sql`select 1 where exists(select 1 from permission_grants where user_id=${a.userId} and platform_scope and capability='admin:access' and revoked_at is null) and exists(select 1 from permission_grants where user_id=${a.userId} and platform_scope and capability='staff:manage' and revoked_at is null)`,
    );
    if (!r.rows.length)
      throw new ForbiddenException('Platform competition management required');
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
      resourceType: 'tournament',
      resourceId: id,
      action: `competition.${action}`,
      reason,
      after: data,
      requestId: randomUUID(),
    });
  }
  private async notify(
    tx: Tx,
    event: typeof s.tournaments.$inferSelect,
    type: string,
    reason: string,
  ) {
    const owners = await tx.execute<{ id: string }>(
      sql`select distinct t.owner_id as id from applications a join teams t on t.id=a.team_id where a.tournament_id=${event.id}`,
    );
    for (const owner of owners.rows)
      await tx.insert(s.notifications).values({
        userId: owner.id,
        tournamentId: event.id,
        gameId: event.gameId,
        type: `competition.${type}`,
        payload: { reason },
        essential: true,
        dedupeKey: randomUUID(),
      });
  }
  private async clock(tx: Tx) {
    return new Date(
      (await tx.execute<{ now: string }>(sql`select clock_timestamp() as now`))
        .rows[0].now,
    );
  }
  private async lock(tx: Tx, id: string) {
    const [e] = await tx
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, id));
    if (!e) throw new NotFoundException('Tournament not found');
    await this.eligibility.lockGame(tx, e.gameId);
    const [locked] = await tx
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, id))
      .for('update');
    return locked;
  }
  private async rule(tx: Tx, id: string, published = true) {
    const [r] = await tx
      .select()
      .from(s.ruleVersions)
      .where(
        and(
          eq(s.ruleVersions.tournamentId, id),
          published
            ? sql`${s.ruleVersions.publishedAt} is not null`
            : undefined,
        ),
      )
      .orderBy(desc(s.ruleVersions.revision))
      .limit(1);
    if (!r) throw new ConflictException('Publish competition rules first');
    return r;
  }
  private rules(r: Record<string, unknown>) {
    const defaults = {
      waitingList: true,
      offerHours: 24,
      noShowMinutes: 10,
      appealMinutes: 30,
      drawMethod: 'random',
      tieBreaker: 'audited_match',
      byes: true,
      teamsPerHeat: 4,
      advance: 2,
      matchesPerStage: 1,
      placementPoints: [10, 6, 3, 1],
      allowEmergencySubstitutions: false,
      maxEmergencySubstitutions: 0,
      broadcastRequired: false,
      independentVerification: true,
      disqualificationRule: 'Staff-confirmed rule violation',
      issuerName: 'Tournament organiser',
      achievementTypes: ['placement'],
    };
    if (Object.keys(r).some((k) => !Object.hasOwn(defaults, k)))
      throw new BadRequestException('Unsupported rule');
    const v = { ...defaults, ...r };
    for (const key of [
      'waitingList',
      'byes',
      'allowEmergencySubstitutions',
      'broadcastRequired',
      'independentVerification',
    ])
      if (typeof v[key as keyof typeof v] !== 'boolean')
        throw new BadRequestException('Invalid rule switch');
    for (const [key, min, max] of [
      ['offerHours', 1, 168],
      ['noShowMinutes', 0, 120],
      ['appealMinutes', 1, 1440],
      ['teamsPerHeat', 2, 100],
      ['advance', 1, 99],
      ['matchesPerStage', 1, 100],
      ['maxEmergencySubstitutions', 0, 100],
    ] as const)
      if (
        !Number.isInteger(v[key]) ||
        Number(v[key]) < min ||
        Number(v[key]) > max
      )
        throw new BadRequestException('Invalid rule threshold');
    if (
      v.advance >= v.teamsPerHeat ||
      !['random', 'seeded', 'manual'].includes(v.drawMethod) ||
      v.tieBreaker !== 'audited_match' ||
      !Array.isArray(v.placementPoints) ||
      v.placementPoints.length > 100 ||
      v.placementPoints.some(
        (x) =>
          typeof x !== 'number' ||
          !Number.isFinite(x) ||
          x < 0 ||
          x > 1000000000 ||
          !/^\d{1,10}(\.\d{1,6})?$/.test(String(x)),
      ) ||
      typeof v.disqualificationRule !== 'string' ||
      v.disqualificationRule.length < 8 ||
      v.disqualificationRule.length > 500 ||
      typeof v.issuerName !== 'string' ||
      v.issuerName.length < 2 ||
      v.issuerName.length > 80 ||
      !Array.isArray(v.achievementTypes) ||
      v.achievementTypes.some(
        (x) =>
          !['placement', 'qualification', 'participation', 'champion'].includes(
            x,
          ),
      )
    )
      throw new BadRequestException('Invalid competition rules');
    return v;
  }
  async prepareLanFixture(a: Principal) {
    if (
      process.env.LOCAL_TOURNAMENT_SETUP !== '1' ||
      process.env.NODE_ENV === 'production'
    )
      throw new NotFoundException();
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.platform(a, tx);
      const [event] = await tx
        .select()
        .from(s.tournaments)
        .where(eq(s.tournaments.slug, 'lan-duel-falcon-vs-zanta'))
        .for('update');
      if (!event)
        throw new ConflictException('Open LAN Duel registration first.');
      await this.access.resource(
        a,
        'tournament:manage',
        { type: 'tournament', id: event.id },
        tx,
      );
      const matches = await tx
        .select()
        .from(s.matches)
        .where(
          and(
            eq(s.matches.tournamentId, event.id),
            sql`${s.matches.state}<>'cancelled'`,
          ),
        );
      if (matches.length === 1 && matches[0].scheduledAt)
        return { matchId: matches[0].id };
      if (
        ![
          'registration_open',
          'registration_closed',
          'participants_locked',
        ].includes(event.state) ||
        matches.length
      )
        throw new ConflictException(
          'This event has already advanced. Review its match operations.',
        );
      const applications = await tx
        .select({
          id: s.applications.id,
          state: s.applications.state,
          name: s.teams.name,
        })
        .from(s.applications)
        .innerJoin(s.teams, eq(s.teams.id, s.applications.teamId))
        .where(
          and(
            eq(s.applications.tournamentId, event.id),
            sql`${s.applications.state} not in ('withdrawn','rejected')`,
          ),
        );
      if (
        applications.some(
          (row) =>
            !['Falcon', 'Zanta'].includes(row.name) ||
            !['submitted', 'under_review', 'accepted'].includes(row.state),
        )
      )
        throw new ConflictException(
          'Review the admission queue before continuing.',
        );
      const missing = ['Falcon', 'Zanta'].filter(
        (name) => !applications.some((row) => row.name === name),
      );
      if (missing.length) {
        if (
          event.registrationClosesAt <= (await this.clock(tx)) ||
          event.state !== 'registration_open'
        )
          throw new ConflictException(
            'Registration closed before both teams applied.',
          );
        return { missing };
      }
      const reason = 'Schedule the local Falcon vs Zanta fixture';
      for (const row of applications.filter(
        (row) => row.state !== 'accepted',
      )) {
        const result = await this.admission(
          a,
          { id: event.id, applicationId: row.id, action: 'accept', reason },
          tx,
        );
        if ('blocked' in result && result.blocked)
          throw new ConflictException(
            row.name + ' did not pass admission eligibility.',
          );
      }
      let version = event.version;
      if (event.state === 'registration_open')
        await this.transition(
          a,
          { id: event.id, version: version++, action: 'close', reason },
          tx,
        );
      if (event.state !== 'participants_locked') {
        const lock = await this.transition(
          a,
          { id: event.id, version, action: 'lock', reason },
          tx,
        );
        if (lock.state !== 'participants_locked')
          throw new ConflictException('Roster eligibility requires review.');
      }
      const draft = await this.operations.draft(
        a,
        {
          tournamentId: event.id,
          revision: 0,
          method: 'random',
          order: [],
          reason,
        },
        tx,
      );
      if (!('id' in draft))
        throw new ConflictException('Draw eligibility requires review.');
      const publication = await this.operations.publish(
        a,
        {
          tournamentId: event.id,
          drawId: draft.id,
          revision: draft.revision,
          reason,
        },
        tx,
      );
      if (!('matches' in publication) || publication.matches !== 1)
        throw new ConflictException(
          'The two-team draw could not be published.',
        );
      const [match] = await tx
        .select()
        .from(s.matches)
        .where(eq(s.matches.tournamentId, event.id));
      await this.operations.schedule(
        a,
        {
          matchId: match.id,
          version: match.version,
          startsAt: event.startsAt.toISOString(),
          durationMinutes: 30,
          preparationMinutes: 0,
          resource: '',
          reason,
        },
        tx,
      );
      return { matchId: match.id };
    });
  }
  async setupLanDuel(a: Principal) {
    if (
      process.env.LOCAL_TOURNAMENT_SETUP !== '1' ||
      process.env.NODE_ENV === 'production'
    )
      throw new NotFoundException();
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.platform(a, tx);
      const slug = 'lan-duel-falcon-vs-zanta';
      const [existing] = await tx
        .select()
        .from(s.tournaments)
        .where(eq(s.tournaments.slug, slug));
      if (existing) {
        const now = await this.clock(tx);
        if (
          ['registration_open', 'registration_closed'].includes(
            existing.state,
          ) &&
          existing.registrationClosesAt <= now
        ) {
          await this.access.resource(
            a,
            'tournament:manage',
            { type: 'tournament', id: existing.id },
            tx,
          );
          const reason = 'Reschedule expired local rehearsal before the draw';
          const deadlines = {
            registrationClosesAt: new Date(+now + 30 * 60000),
            participantLockAt: new Date(+now + 45 * 60000),
            startsAt: new Date(+now + 60 * 60000),
          };
          await tx
            .update(s.tournaments)
            .set({ ...deadlines, version: existing.version + 1 })
            .where(eq(s.tournaments.id, existing.id));
          await this.log(tx, a, existing.id, 'local_rescheduled', reason, {
            previousStart: existing.startsAt,
            ...deadlines,
          });
          await this.notify(tx, existing, 'admission_changed', reason);
          if (existing.state === 'registration_closed')
            await this.transition(
              a,
              {
                id: existing.id,
                version: existing.version + 1,
                action: 'open',
                reason,
              },
              tx,
            );
          return { id: existing.id, state: 'registration_open' };
        }
        return { id: existing.id, state: existing.state };
      }

      const [setup] = (
        await tx.execute<{ gameId: string; policyId: string }>(sql`
        select g.id as "gameId", p.id as "policyId" from games g
        join eligibility_policies p on p.game_id=g.id and p.tournament_id is null
        where g.slug='lan-duel' and g.archived_at is null and g.published_at is not null
        and p.revision=1 and p.published_at is not null and p.requirements->>'mode'='preparation'
      `)
      ).rows;
      if (!setup)
        throw new ConflictException(
          'Publish LAN Duel preparation policy revision 1 first.',
        );
      const now = await this.clock(tx);
      const minutesFromNow = (minutes: number) =>
        new Date(+now + minutes * 60_000).toISOString();
      const reason = 'Local Falcon vs Zanta LAN test';
      const event = await this.save(
        a,
        {
          ...setup,
          category: 'community',
          name: 'Falcon vs Zanta',
          description: 'Two-team LAN Duel test tournament.',
          capacity: 2,
          registrationOpensAt: minutesFromNow(-5),
          registrationClosesAt: minutesFromNow(30),
          participantLockAt: minutesFromNow(45),
          startsAt: minutesFromNow(60),
          format: 'single_elimination',
          rosterMin: 1,
          rosterMax: 1,
          lineupSize: 1,
          rules: {},
          reason,
        },
        tx,
        slug,
      );
      await this.transition(
        a,
        { id: event.id, version: event.version, action: 'publish', reason },
        tx,
      );
      const { state } = await this.transition(
        a,
        { id: event.id, version: event.version + 1, action: 'open', reason },
        tx,
      );
      return { id: event.id, state };
    });
  }
  async save(
    a: Principal,
    i: EventInput,
    parent?: Tx,
    slug: string = randomUUID(),
  ) {
    const reason = this.reason(i.reason),
      rules = this.rules(i.rules);
    return (parent ?? this.database.db).transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.access.session(a, false, tx);
      const game = await this.eligibility.lockGame(tx, i.gameId);
      await this.catalogue.publishedTitle(i.gameId, tx);
      let old: typeof s.tournaments.$inferSelect | undefined;
      if (i.id) {
        old = await this.lock(tx, i.id);
        await this.access.resource(
          a,
          'tournament:manage',
          { type: 'tournament', id: old.id },
          tx,
        );
        if (
          old.version !== i.version ||
          old.gameId !== i.gameId ||
          old.category !== i.category ||
          old.organisationId !== (i.organisationId ?? null) ||
          old.seasonId !== (i.seasonId ?? null)
        )
          throw new ConflictException(
            'Reload the event; ownership and title cannot change',
          );
        if (old.state !== 'draft')
          throw new ConflictException(
            'Published configuration is frozen; use admission controls for deadlines/capacity',
          );
      } else {
        const [user] = await tx
          .select()
          .from(s.users)
          .where(eq(s.users.id, a.userId));
        if (!user.emailVerifiedAt || !user.profileCompletedAt)
          throw new ForbiddenException('Complete a verified profile');
        const suspended = await tx.execute(
          sql`select 1 from suspensions where user_id=${a.userId} and revoked_at is null and starts_at<=clock_timestamp() and (ends_at is null or ends_at>clock_timestamp()) and (game_id=${i.gameId} or game_id is null and tournament_id is null)`,
        );
        if (suspended.rows.length)
          throw new ForbiddenException('Competition access suspended');
        if (i.category === 'official') await this.platform(a, tx);
        if (i.category === 'publisher') {
          if (!i.organisationId)
            throw new BadRequestException('Choose an organisation');
          await this.access.resource(
            a,
            'tournaments:create',
            { type: 'organisation', id: i.organisationId },
            tx,
          );
          const allowed = await tx
            .select()
            .from(s.organisationGames)
            .where(
              and(
                eq(s.organisationGames.organisationId, i.organisationId),
                eq(s.organisationGames.gameId, i.gameId),
                isNull(s.organisationGames.revokedAt),
              ),
            );
          if (!allowed.length)
            throw new ForbiddenException(
              'Organisation title is not authorised',
            );
        }
      }
      if (
        (i.category !== 'official' && i.seasonId) ||
        (i.category !== 'publisher' && i.organisationId)
      )
        throw new BadRequestException('Invalid organiser category');
      if (i.seasonId) {
        const [season] = await tx
          .select()
          .from(s.seasons)
          .where(eq(s.seasons.id, i.seasonId));
        if (!season || season.gameId !== i.gameId || season.archivedAt)
          throw new BadRequestException('Season does not match title');
      }
      const dates = [
        i.registrationOpensAt,
        i.registrationClosesAt,
        i.participantLockAt,
        i.startsAt,
      ].map((x) => new Date(x));
      if (
        dates.some((d) => !Number.isFinite(+d)) ||
        !(
          +dates[0] < +dates[1] &&
          +dates[1] <= +dates[2] &&
          +dates[2] <= +dates[3]
        )
      )
        throw new BadRequestException('Use opening < closing <= lock <= start');
      if (
        !Array.isArray(game.policy.formats) ||
        !game.policy.formats.includes(i.format) ||
        i.rosterMin < game.rosterMin ||
        i.rosterMax > game.rosterMax ||
        i.rosterMin > i.rosterMax ||
        i.lineupSize < 1 ||
        i.lineupSize > i.rosterMin
      )
        throw new BadRequestException('Invalid title format or roster');
      const [policy] = await tx
        .select()
        .from(s.eligibilityPolicies)
        .where(eq(s.eligibilityPolicies.id, i.policyId));
      if (
        !policy?.publishedAt ||
        policy.gameId !== i.gameId ||
        (policy.tournamentId && policy.tournamentId !== old?.id)
      )
        throw new BadRequestException('Select an applicable published policy');
      validateRequirements(policy.requirements);
      const values = {
        gameId: i.gameId,
        ownerId: old?.ownerId ?? a.userId,
        organisationId: i.organisationId ?? null,
        seasonId: i.seasonId ?? null,
        category: i.category,
        name: i.name.trim(),
        description: i.description.trim(),
        capacity: i.capacity,
        registrationOpensAt: dates[0],
        registrationClosesAt: dates[1],
        participantLockAt: dates[2],
        startsAt: dates[3],
        version: (old?.version ?? 0) + 1,
      };
      const [event] = old
        ? await tx
            .update(s.tournaments)
            .set(values)
            .where(eq(s.tournaments.id, old.id))
            .returning()
        : await tx
            .insert(s.tournaments)
            .values({ ...values, slug })
            .returning();
      const previous = await tx
        .select()
        .from(s.ruleVersions)
        .where(eq(s.ruleVersions.tournamentId, event.id))
        .orderBy(desc(s.ruleVersions.revision))
        .limit(1);
      await tx.insert(s.ruleVersions).values({
        tournamentId: event.id,
        gameId: i.gameId,
        revision: (previous[0]?.revision ?? 0) + 1,
        eligibilityPolicyId: i.policyId,
        format: i.format,
        rosterMin: i.rosterMin,
        rosterMax: i.rosterMax,
        lineupSize: i.lineupSize,
        rules,
        createdBy: a.userId,
        changeReason: reason,
      });
      await this.log(tx, a, event.id, 'draft_saved', reason);
      return event;
    });
  }
  async season(
    a: Principal,
    i: {
      gameId: string;
      name: string;
      startsAt: string;
      endsAt: string;
      reason: string;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.platform(a, tx);
      await this.catalogue.publishedTitle(i.gameId, tx);
      if (+new Date(i.startsAt) >= +new Date(i.endsAt))
        throw new BadRequestException('Invalid season dates');
      const [season] = await tx
        .insert(s.seasons)
        .values({
          gameId: i.gameId,
          name: i.name,
          slug: randomUUID(),
          startsAt: new Date(i.startsAt),
          endsAt: new Date(i.endsAt),
        })
        .returning();
      await this.log(tx, a, season.id, 'season_created', this.reason(i.reason));
      return season;
    });
  }
  async list() {
    const { items } = await this.publicViews.discover({}, 100);
    return { items };
  }
  async workspace(a: Principal) {
    await this.access.session(a, false);
    const all = await this.database.db
      .select()
      .from(s.tournaments)
      .orderBy(desc(s.tournaments.createdAt))
      .limit(200);
    const items = [] as typeof all;
    for (const e of all)
      try {
        if (!(e.category === 'community' && e.ownerId === a.userId))
          await this.access.resource(a, 'tournament:manage', {
            type: 'tournament',
            id: e.id,
          });
        items.push(e);
      } catch {
        /* scoped */
      }
    let canLateOverride = false;
    try {
      await this.database.db.transaction((tx) => this.platform(a, tx));
      canLateOverride = true;
    } catch (e) {
      if (!(e instanceof ForbiddenException)) throw e;
    }
    return {
      items,
      canLateOverride,
      seasons: canLateOverride
        ? await this.database.db
            .select()
            .from(s.seasons)
            .orderBy(desc(s.seasons.createdAt))
            .limit(100)
        : [],
    };
  }
  async manage(a: Principal, id: string) {
    await this.access.resource(a, 'tournament:manage', {
      type: 'tournament',
      id,
    });
    const [event] = await this.database.db
      .select()
      .from(s.tournaments)
      .where(eq(s.tournaments.id, id));
    const rules = await this.database.db.transaction((tx) =>
      this.rule(tx, id, false),
    );
    const automation = await this.marketSettings(this.database.db, id);
    const [prizePayment] = await this.database.db
      .select({
        status: s.tournamentPrizePayments.status,
        reason: s.tournamentPrizePayments.reason,
        signature: s.tournamentPrizePayments.signature,
        snapshot: s.tournamentPrizePayments.snapshotId,
        recipients: s.tournamentPrizePayments.recipients,
        amounts: s.tournamentPrizePayments.amounts,
      })
      .from(s.tournamentPrizePayments)
      .where(eq(s.tournamentPrizePayments.tournamentId, id));
    return { event, rules, automation, prizePayment: prizePayment ?? null };
  }
  private async marketSettings(db: Pick<Tx, 'execute'>, id: string) {
    const {
      rows: [settings],
    } =
      await db.execute(sql`select enabled,lead_hours as "leadHours",seed,budget,
      (select coalesce(sum(seed),0)::text from fixture_funding where tournament_id=${id}) as committed, funding_issue as issue,
      (select coalesce(json_agg(json_build_object('id',m.id,'ordinal',m.ordinal,'cutoff',to_timestamp(f.cutoff_seconds)) order by m.ordinal),'[]'::json)
       from fixture_funding f join matches m on m.id=f.match_id
       where f.tournament_id=${id} and f.seed>0 and f.signed_transaction is null and m.started_at is null
         and m.state in ('scheduled','awaiting_attendance') and floor(extract(epoch from m.scheduled_at)) is distinct from f.cutoff_seconds) as reviews
      from market_automation where tournament_id=${id}`);
    return settings ?? null;
  }
  async saveMarketSettings(
    a: Principal,
    i: {
      id: string;
      enabled: boolean;
      leadHours: number;
      seed: number;
      budget: number;
    },
  ) {
    if (i.budget < i.seed)
      throw new BadRequestException('Budget must cover at least one fixture');
    // Every fixture is funded from the shared treasury, so organisers without
    // platform staff access work within a platform-set ceiling.
    if (
      !a.capabilities.has('admin:access') &&
      (i.seed > limit('MARKET_MAX_SEED', 100) ||
        i.budget > limit('MARKET_MAX_BUDGET', 1000))
    )
      throw new BadRequestException(
        `Seed is limited to ${limit('MARKET_MAX_SEED', 100)} and budget to ${limit('MARKET_MAX_BUDGET', 1000)} Test USDC`,
      );
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      await this.lock(tx, i.id);
      await this.access.resource(
        a,
        'tournament:manage',
        { type: 'tournament', id: i.id },
        tx,
      );
      await tx.execute(
        sql`select tournament_id from market_automation where tournament_id=${i.id} for update`,
      );
      const current = await this.marketSettings(tx, i.id);
      if (Number(current?.committed ?? 0) > i.budget)
        throw new ConflictException('Budget must cover all committed funding');
      const values = {
        enabled: i.enabled,
        leadHours: i.leadHours,
        seed: i.seed,
        budget: i.budget,
      };
      await tx
        .insert(s.marketAutomation)
        .values({ tournamentId: i.id, ...values })
        .onConflictDoUpdate({
          target: s.marketAutomation.tournamentId,
          set: { ...values, fundingIssue: null },
        });
      await this.log(
        tx,
        a,
        i.id,
        'market_settings',
        'Updated Devnet market automation',
        values,
      );
      return this.marketSettings(tx, i.id);
    });
  }
  async detail(id: string) {
    const { event, rules, requirements, organiser } =
      await this.publicViews.event(id);
    return { event, rules, requirements, organiser };
  }
  async transition(
    a: Principal,
    i: {
      id: string;
      version: number;
      action: string;
      reason: string;
      capacity?: number;
      closesAt?: string;
    },
    parent?: Tx,
  ) {
    const reason = this.reason(i.reason);
    return (parent ?? this.database.db).transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const e = await this.lock(tx, i.id);
      await this.access.resource(
        a,
        'tournament:manage',
        { type: 'tournament', id: e.id },
        tx,
      );
      if (e.version !== i.version)
        throw new ConflictException('Reload the event');
      const now = await this.clock(tx);
      let state = e.state;
      const changes: Partial<typeof s.tournaments.$inferInsert> = {
        version: e.version + 1,
      };
      if (i.action === 'publish') {
        await this.platform(a, tx);
        if (e.state !== 'draft' || e.participantLockAt <= now)
          throw new ConflictException(
            'Publication requires a future participant lock',
          );
        const r = await this.rule(tx, e.id, false);
        await tx
          .update(s.ruleVersions)
          .set({ publishedAt: now })
          .where(eq(s.ruleVersions.id, r.id));
        changes.publishedAt = now;
        state = 'published';
      } else if (i.action === 'open') {
        if (
          !['published', 'registration_closed'].includes(e.state) ||
          now < e.registrationOpensAt ||
          now >= e.registrationClosesAt
        )
          throw new ConflictException('Outside registration window');
        const [reopens] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(s.auditEvents)
          .where(
            and(
              eq(s.auditEvents.resourceType, 'tournament'),
              eq(s.auditEvents.resourceId, e.id),
              eq(s.auditEvents.action, 'competition.open'),
              sql`${s.auditEvents.createdAt}>clock_timestamp()-interval '1 hour'`,
            ),
          );
        if (reopens.n >= 3)
          throw new ConflictException(
            'Registration was reopened too often; try again later',
          );
        state = 'registration_open';
        changes.registrationClosedAt = null;
      } else if (i.action === 'close') {
        if (!['published', 'registration_open'].includes(e.state))
          throw new ConflictException('Cannot close registration');
        state = 'registration_closed';
        changes.registrationClosedAt = now;
      } else if (i.action === 'adjust') {
        if (
          !['published', 'registration_open', 'registration_closed'].includes(
            e.state,
          )
        )
          throw new ConflictException('Admissions configuration is locked');
        const occupied = Number(
          (
            await tx.execute<{ n: string }>(
              sql`select (select count(*) from entries where tournament_id=${e.id} and released_at is null)+(select count(*) from waiting_list_offers where tournament_id=${e.id} and state='pending' and expires_at>clock_timestamp()) as n`,
            )
          ).rows[0].n,
        );
        if (i.capacity !== undefined) {
          if (i.capacity < occupied)
            throw new ConflictException(
              'Capacity is below accepted participants',
            );
          changes.capacity = i.capacity;
        }
        if (i.closesAt) {
          const date = new Date(i.closesAt);
          if (date <= e.registrationOpensAt || date > e.participantLockAt)
            throw new BadRequestException('Invalid closing deadline');
          changes.registrationClosesAt = date;
        }
        await this.notify(tx, e, 'admission_changed', reason);
      } else if (i.action === 'lock') {
        if (e.state !== 'registration_closed')
          throw new ConflictException('Close and review applications first');
        const pending = await tx
          .select()
          .from(s.applications)
          .where(
            and(
              eq(s.applications.tournamentId, e.id),
              sql`${s.applications.state} in ('submitted','under_review','waitlisted')`,
            ),
          );
        if (pending.length)
          throw new ConflictException(
            'Resolve pending applications and waiting list first',
          );
        const accepted = await tx
          .select()
          .from(s.entries)
          .where(
            and(eq(s.entries.tournamentId, e.id), isNull(s.entries.releasedAt)),
          );
        if (accepted.length < 2)
          throw new ConflictException(
            'At least two accepted teams are required',
          );
        const rostersToLock: string[] = [];
        for (const entry of accepted) {
          const r = await tx
            .select()
            .from(s.rosterSnapshots)
            .where(eq(s.rosterSnapshots.entryId, entry.id))
            .orderBy(desc(s.rosterSnapshots.revision))
            .limit(1);
          const decision = await this.eligibility.checkpointInTransaction(tx, {
            teamId: entry.teamId,
            tournamentId: e.id,
            ruleVersionId: r[0].ruleVersionId,
            checkpoint: 'roster_lock',
          });
          if (!decision.allowed) return { blocked: true, decision };
          rostersToLock.push(r[0].id);
        }
        for (const rosterId of rostersToLock)
          await tx
            .update(s.rosterSnapshots)
            .set({ lockedAt: now })
            .where(eq(s.rosterSnapshots.id, rosterId));
        state = 'participants_locked';
      } else if (i.action === 'cancel') {
        if (['completed', 'archived', 'cancelled'].includes(e.state))
          throw new ConflictException('Cannot cancel this competition state');
        if (e.state === 'in_progress') await this.platform(a, tx);
        const unresolvedOperations = await tx.execute(
          sql`select 1 where exists(select 1 from disputes where tournament_id=${e.id} and state in ('open','under_review','escalated')) or exists(select 1 from stream_sessions ss join matches m on m.id=ss.match_id where m.tournament_id=${e.id} and ss.state in ('ready','live','interrupted'))`,
        );
        if (unresolvedOperations.rows.length)
          throw new ConflictException(
            'Resolve open reviews and stop active broadcasts before cancelling the event',
          );
        state = 'cancelled';
        changes.closedAt = now;
        await tx
          .update(s.matches)
          .set({
            state: 'cancelled',
            cancellationReason: reason,
            version: sql`${s.matches.version}+1`,
          })
          .where(
            and(
              eq(s.matches.tournamentId, e.id),
              sql`${s.matches.state} not in ('completed','cancelled')`,
            ),
          )
          .returning({ id: s.matches.id })
          .then((rows) =>
            closeFixtureMarkets(
              tx,
              rows.map((r) => r.id),
            ),
          );
        await tx
          .update(s.stages)
          .set({ state: 'cancelled', version: sql`${s.stages.version}+1` })
          .where(
            and(
              eq(s.stages.tournamentId, e.id),
              sql`${s.stages.state}<>'completed'`,
            ),
          );
        await tx
          .update(s.applications)
          .set({
            state: 'withdrawn',
            decisionReason: reason,
            version: sql`${s.applications.version}+1`,
          })
          .where(
            and(
              eq(s.applications.tournamentId, e.id),
              sql`${s.applications.state} in ('submitted','under_review','waitlisted')`,
            ),
          );

        await tx
          .update(s.entries)
          .set({ releasedAt: now, releaseReason: reason })
          .where(
            and(eq(s.entries.tournamentId, e.id), isNull(s.entries.releasedAt)),
          );
        await tx
          .update(s.waitingListOffers)
          .set({ state: 'revoked', respondedAt: now })
          .where(
            and(
              eq(s.waitingListOffers.tournamentId, e.id),
              eq(s.waitingListOffers.state, 'pending'),
            ),
          );
        await this.notify(tx, e, 'cancelled', reason);
      } else if (i.action === 'archive') {
        if (e.state !== 'completed')
          throw new ConflictException(
            'Only a completed competition can be archived',
          );
        state = 'archived';
      } else
        throw new BadRequestException(
          'Unsupported lifecycle action; scheduling and verified completion belong to their owning phases',
        );
      if (['publish', 'open'].includes(i.action))
        await tx.execute(
          sql`insert into notifications(user_id,game_id,tournament_id,type,payload,essential,dedupe_key) select p.user_id,${e.gameId},${e.id},${i.action === 'publish' ? 'competition.published' : 'competition.registration_open'},'{}'::jsonb,false,${`event:${e.id}:${i.action}`} from player_game_profiles p join users u on u.id=p.user_id where p.game_id=${e.gameId} and u.disabled_at is null and u.anonymised_at is null on conflict do nothing`,
        );
      await tx
        .update(s.tournaments)
        .set({ ...changes, state })
        .where(eq(s.tournaments.id, e.id));
      await this.log(tx, a, e.id, i.action, reason, {
        previous: e.state,
        state,
        ...changes,
      });
      return { state };
    });
  }
  async apply(
    a: Principal,
    i: {
      id: string;
      teamId: string;
      rosterUserIds: string[];
      reason?: string;
      late?: boolean;
    },
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const e = await this.lock(tx, i.id);
      await this.access.resource(
        a,
        'team:manage',
        { type: 'team', id: i.teamId },
        tx,
      );
      const now = await this.clock(tx);
      if (i.late) {
        await this.platform(a, tx);
        this.reason(i.reason ?? '');
      }
      if (
        !e.publishedAt ||
        !['registration_open', 'registration_closed'].includes(e.state) ||
        now >= e.participantLockAt ||
        (!i.late &&
          (e.state !== 'registration_open' ||
            now < e.registrationOpensAt ||
            now >= e.registrationClosesAt ||
            e.registrationClosedAt))
      )
        throw new ConflictException('Applications are closed');
      const r = await this.rule(tx, e.id);
      if (!r.rules.waitingList) {
        const occupied = Number(
          (
            await tx.execute<{ n: string }>(
              sql`select (select count(*) from entries where tournament_id=${e.id} and released_at is null)+(select count(*) from waiting_list_offers where tournament_id=${e.id} and state='pending' and expires_at>clock_timestamp()) as n`,
            )
          ).rows[0].n,
        );
        if (occupied >= e.capacity)
          throw new ConflictException(
            'Capacity reached and waiting list is disabled',
          );
      }
      const previous = await tx
        .select()
        .from(s.applications)
        .where(
          and(
            eq(s.applications.teamId, i.teamId),
            eq(s.applications.tournamentId, e.id),
          ),
        );
      if (previous.length)
        throw new ConflictException('This team already has an application');
      const decision = await this.eligibility.checkpointInTransaction(tx, {
        teamId: i.teamId,
        tournamentId: e.id,
        ruleVersionId: r.id,
        checkpoint: 'application',
        rosterUserIds: i.rosterUserIds,
      });
      if (!decision.allowed) return { blocked: true, decision };
      const [application] = await tx
        .insert(s.applications)
        .values({
          tournamentId: e.id,
          teamId: i.teamId,
          gameId: e.gameId,
          ruleVersionId: r.id,
          appliedBy: a.userId,
          evaluationId: decision.evaluationId,
          lateOverrideReason: i.late ? i.reason : null,
        })
        .returning();
      await this.log(
        tx,
        a,
        e.id,
        'applied',
        i.reason ?? 'Team applied during registration',
        { applicationId: application.id, rosterUserIds: i.rosterUserIds },
      );
      return application;
    });
  }
  async queue(a: Principal, id: string, mine = false) {
    await this.access.session(a, false);
    if (!mine)
      await this.access.resource(a, 'tournament:manage', {
        type: 'tournament',
        id,
      });
    const rows = await this.database.db
      .select({
        application: s.applications,
        teamName: s.teams.name,
        ownerId: s.teams.ownerId,
      })
      .from(s.applications)
      .innerJoin(s.teams, eq(s.teams.id, s.applications.teamId))
      .where(
        and(
          eq(s.applications.tournamentId, id),
          mine ? eq(s.teams.ownerId, a.userId) : undefined,
        ),
      )
      .orderBy(s.applications.submittedAt);
    return {
      items: rows,
      offers: (
        await this.database.db.execute(
          sql`select o.id,o.state,o.expires_at as "expiresAt",w.team_id as "teamId" from waiting_list_offers o join waiting_list_entries w on w.id=o.waiting_list_entry_id join teams t on t.id=w.team_id where o.tournament_id=${id} and (${!mine} or t.owner_id=${a.userId}) order by o.created_at desc`,
        )
      ).rows,
    };
  }
  private async expire(tx: Tx, id: string, now: Date) {
    const expired = await tx
      .update(s.waitingListOffers)
      .set({ state: 'expired', respondedAt: now })
      .where(
        and(
          eq(s.waitingListOffers.tournamentId, id),
          eq(s.waitingListOffers.state, 'pending'),
          sql`${s.waitingListOffers.expiresAt}<=${now.toISOString()}::timestamptz`,
        ),
      )
      .returning();
    for (const offer of expired) {
      const [waiting] = await tx
        .update(s.waitingListEntries)
        .set({ removedAt: now, reason: 'Waiting offer expired' })
        .where(eq(s.waitingListEntries.id, offer.waitingListEntryId))
        .returning();
      await tx
        .update(s.applications)
        .set({ state: 'withdrawn', decisionReason: 'Waiting offer expired' })
        .where(eq(s.applications.id, waiting.applicationId));
      const [team] = await tx
        .select()
        .from(s.teams)
        .where(eq(s.teams.id, waiting.teamId));
      await tx
        .insert(s.notifications)
        .values({
          userId: team.ownerId,
          tournamentId: id,
          gameId: team.gameId,
          teamId: team.id,
          type: 'admission.offer_expired',
          payload: { offerId: offer.id },
          essential: true,
          dedupeKey: `offer-expired:${offer.id}`,
        })
        .onConflictDoNothing();
      await tx.insert(s.auditEvents).values({
        actorKind: 'system',
        action: 'competition.offer_expired',
        resourceType: 'tournament',
        resourceId: id,
        requestId: randomUUID(),
        reason: 'Server-time offer deadline elapsed',
        after: { offerId: offer.id },
      });
    }
  }
  async expireOffers() {
    const due = await this.database.db.execute<{ id: string }>(
      sql`select distinct tournament_id as id from waiting_list_offers where state='pending' and expires_at<=clock_timestamp() limit 100`,
    );
    for (const event of due.rows)
      await this.database.db.transaction(async (tx) => {
        await tx.execute(STAFF_LOCK);
        await this.lock(tx, event.id);
        await this.expire(tx, event.id, await this.clock(tx));
      });
  }
  async closeDueRegistration() {
    const due = (
      await this.database.db.execute<{ id: string }>(
        sql`select id from tournaments where state in ('published','registration_open') and registration_closes_at<=clock_timestamp() order by registration_closes_at,id limit 100`,
      )
    ).rows;
    for (const item of due)
      await this.database.db.transaction(async (tx) => {
        await tx.execute(STAFF_LOCK);
        const event = await this.lock(tx, item.id);
        const now = await this.clock(tx);
        if (
          !['published', 'registration_open'].includes(event.state) ||
          event.registrationClosesAt > now
        )
          return;
        await tx
          .update(s.tournaments)
          .set({
            state: 'registration_closed',
            registrationClosedAt: now,
            version: event.version + 1,
          })
          .where(eq(s.tournaments.id, event.id));
        await tx.insert(s.auditEvents).values({
          actorKind: 'system',
          resourceType: 'tournament',
          resourceId: event.id,
          tournamentId: event.id,
          action: 'competition.deadline_closed',
          requestId: randomUUID(),
          reason: 'The published server-time application deadline elapsed',
        });
        await this.notify(
          tx,
          event,
          'registration_closed',
          'The published application window has closed; timely applications remain available for staff review',
        );
      });
  }
  async admission(
    a: Principal,
    i: {
      id: string;
      applicationId?: string;
      action: string;
      reason: string;
      offerId?: string;
    },
    parent?: Tx,
  ) {
    const reason = this.reason(i.reason);
    return (parent ?? this.database.db).transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const e = await this.lock(tx, i.id),
        now = await this.clock(tx);
      await this.expire(tx, e.id, now);
      if (
        !['registration_open', 'registration_closed'].includes(e.state) ||
        now >= e.participantLockAt ||
        now >= e.startsAt
      )
        throw new ConflictException('Admissions are locked');
      const playerAction = [
        'withdraw',
        'offer_accept',
        'offer_decline',
      ].includes(i.action);
      if (!playerAction)
        await this.access.resource(
          a,
          'tournament:manage',
          { type: 'tournament', id: e.id },
          tx,
        );
      let offer: typeof s.waitingListOffers.$inferSelect | undefined;
      let applicationId = i.applicationId;
      if (i.offerId) {
        const [o] = await tx
          .select()
          .from(s.waitingListOffers)
          .where(
            and(
              eq(s.waitingListOffers.id, i.offerId),
              eq(s.waitingListOffers.tournamentId, e.id),
            ),
          );
        if (!o || o.state !== 'pending')
          throw new ConflictException('Offer is no longer available');
        offer = o;
        const [w] = await tx
          .select()
          .from(s.waitingListEntries)
          .where(eq(s.waitingListEntries.id, o.waitingListEntryId));
        applicationId = w.applicationId;
      }
      const [app] = await tx
        .select()
        .from(s.applications)
        .where(
          and(
            eq(s.applications.id, applicationId!),
            eq(s.applications.tournamentId, e.id),
          ),
        );
      if (!app) throw new NotFoundException('Application not found');
      if (playerAction)
        await this.access.resource(
          a,
          'team:manage',
          { type: 'team', id: app.teamId },
          tx,
        );
      if (['withdraw', 'reject', 'revoke'].includes(i.action)) {
        if (['withdrawn', 'rejected'].includes(app.state))
          throw new ConflictException(
            'This application decision is already final',
          );
        if (i.action === 'revoke' && app.state !== 'accepted')
          throw new ConflictException('Entry is not accepted');
        if (i.action === 'reject' && app.state === 'accepted')
          throw new ConflictException('Use acceptance revocation');
        await tx
          .update(s.entries)
          .set({ releasedAt: now, releaseReason: reason })
          .where(
            and(
              eq(s.entries.applicationId, app.id),
              isNull(s.entries.releasedAt),
            ),
          );
        await tx
          .update(s.applications)
          .set({
            state: i.action === 'withdraw' ? 'withdrawn' : 'rejected',
            reviewedBy: a.userId,
            reviewedAt: now,
            decisionReason: reason,
            version: app.version + 1,
          })
          .where(eq(s.applications.id, app.id));
        await tx
          .update(s.waitingListEntries)
          .set({ removedAt: now, reason })
          .where(eq(s.waitingListEntries.applicationId, app.id));
        await tx.execute(
          sql`update waiting_list_offers set state='revoked',responded_at=${now.toISOString()}::timestamptz where tournament_id=${e.id} and state='pending' and waiting_list_entry_id in (select id from waiting_list_entries where application_id=${app.id})`,
        );
      } else if (i.action === 'offer_decline') {
        if (!offer) throw new BadRequestException('Choose an offer');
        await tx
          .update(s.waitingListOffers)
          .set({ state: 'declined', respondedAt: now })
          .where(eq(s.waitingListOffers.id, offer.id));
        await tx
          .update(s.waitingListEntries)
          .set({ removedAt: now, reason })
          .where(eq(s.waitingListEntries.id, offer.waitingListEntryId));
        await tx
          .update(s.applications)
          .set({ state: 'withdrawn', decisionReason: reason })
          .where(eq(s.applications.id, app.id));
      } else if (i.action === 'waitlist') {
        const r = await this.rule(tx, e.id);
        if (
          !r.rules.waitingList ||
          !['submitted', 'under_review'].includes(app.state)
        )
          throw new ConflictException('Cannot waitlist this application');
        const position = Number(
          (
            await tx.execute<{ n: string }>(
              sql`select coalesce(max(position),0)+1 as n from waiting_list_entries where tournament_id=${e.id}`,
            )
          ).rows[0].n,
        );
        await tx.insert(s.waitingListEntries).values({
          applicationId: app.id,
          tournamentId: e.id,
          gameId: e.gameId,
          teamId: app.teamId,
          position,
        });
        await tx
          .update(s.applications)
          .set({
            state: 'waitlisted',
            reviewedBy: a.userId,
            reviewedAt: now,
            decisionReason: reason,
          })
          .where(eq(s.applications.id, app.id));
      } else if (['accept', 'offer', 'offer_accept'].includes(i.action)) {
        if (!['submitted', 'under_review', 'waitlisted'].includes(app.state))
          throw new ConflictException('Application cannot be accepted');
        if (app.state === 'waitlisted' && i.action === 'accept')
          throw new ConflictException('Use a recorded waiting-list offer');
        const record = await tx
          .select()
          .from(s.auditEvents)
          .where(
            and(
              eq(s.auditEvents.resourceType, 'tournament'),
              eq(s.auditEvents.resourceId, e.id),
              eq(s.auditEvents.action, 'competition.applied'),
              sql`${s.auditEvents.after}->>'applicationId'=${app.id}`,
            ),
          )
          .limit(1);
        const ids = record[0]?.after?.rosterUserIds as string[] | undefined;
        if (!ids)
          throw new ConflictException('Application has no roster evidence');
        const decision = await this.eligibility.checkpointInTransaction(tx, {
          teamId: app.teamId,
          tournamentId: e.id,
          ruleVersionId: app.ruleVersionId,
          checkpoint: 'approval',
          rosterUserIds: ids,
        });
        if (!decision.allowed) return { blocked: true, decision };
        const occupied = Number(
          (
            await tx.execute<{ n: string }>(
              sql`select (select count(*) from entries where tournament_id=${e.id} and released_at is null)+(select count(*) from waiting_list_offers where tournament_id=${e.id} and state='pending' and id<>${offer?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid) as n`,
            )
          ).rows[0].n,
        );
        if (occupied >= e.capacity)
          throw new ConflictException('No participant slots available');
        if (i.action === 'offer') {
          const [first] = await tx
            .select()
            .from(s.waitingListEntries)
            .where(
              and(
                eq(s.waitingListEntries.tournamentId, e.id),
                isNull(s.waitingListEntries.removedAt),
                sql`not exists(select 1 from waiting_list_offers o where o.waiting_list_entry_id=${s.waitingListEntries.id} and o.state='pending')`,
              ),
            )
            .orderBy(s.waitingListEntries.position)
            .limit(1);
          if (!first || first.applicationId !== app.id)
            throw new ConflictException(
              'Offer the earliest waiting team first',
            );
          const r = await this.rule(tx, e.id);
          await tx.insert(s.waitingListOffers).values({
            waitingListEntryId: first.id,
            tournamentId: e.id,
            offeredBy: a.userId,
            expiresAt: new Date(
              Math.min(
                +now + Number(r.rules.offerHours) * 3600000,
                +e.participantLockAt,
              ),
            ),
          });
        } else {
          if (i.action === 'offer_accept' && !offer)
            throw new BadRequestException('Choose an offer');
          const [entry] = await tx
            .insert(s.entries)
            .values({
              applicationId: app.id,
              tournamentId: e.id,
              teamId: app.teamId,
              gameId: e.gameId,
              acceptedBy: offer?.offeredBy ?? a.userId,
            })
            .returning();
          const [roster] = await tx
            .insert(s.rosterSnapshots)
            .values({
              entryId: entry.id,
              teamId: app.teamId,
              tournamentId: e.id,
              ruleVersionId: app.ruleVersionId,
              revision: 1,
              createdBy: a.userId,
              reason,
            })
            .returning();
          const members = await tx
            .select({
              member: s.teamMembers,
              user: s.users,
              profile: s.playerGameProfiles,
            })
            .from(s.teamMembers)
            .innerJoin(s.users, eq(s.users.id, s.teamMembers.userId))
            .innerJoin(
              s.playerGameProfiles,
              and(
                eq(s.playerGameProfiles.userId, s.users.id),
                eq(s.playerGameProfiles.gameId, e.gameId),
              ),
            )
            .where(
              and(
                eq(s.teamMembers.teamId, app.teamId),
                isNull(s.teamMembers.leftAt),
              ),
            );
          await tx.insert(s.rosterPlayers).values(
            members
              .filter((m) => ids.includes(m.user.id))
              .map((m) => ({
                rosterId: roster.id,
                teamId: app.teamId,
                membershipId: m.member.id,
                userId: m.user.id,
                displayNameSnapshot: m.user.displayName,
                handleSnapshot: m.profile.handle,
              })),
          );
          await tx
            .update(s.applications)
            .set({
              state: 'accepted',
              reviewedBy: offer?.offeredBy ?? a.userId,
              reviewedAt: now,
              decisionReason: reason,
              version: app.version + 1,
            })
            .where(eq(s.applications.id, app.id));
          if (offer)
            await tx
              .update(s.waitingListOffers)
              .set({ state: 'accepted', respondedAt: now })
              .where(eq(s.waitingListOffers.id, offer.id));
          await tx
            .update(s.waitingListEntries)
            .set({ removedAt: now, reason })
            .where(eq(s.waitingListEntries.applicationId, app.id));
        }
      } else throw new BadRequestException('Unknown admission action');
      if (['accept', 'offer', 'offer_accept'].includes(i.action)) {
        const occupied = Number(
          (
            await tx.execute<{ n: string }>(
              sql`select (select count(*) from entries where tournament_id=${e.id} and released_at is null)+(select count(*) from waiting_list_offers where tournament_id=${e.id} and state='pending' and expires_at>clock_timestamp()) as n`,
            )
          ).rows[0].n,
        );
        if (occupied >= e.capacity)
          await this.notify(
            tx,
            e,
            'capacity_reached',
            'All available participant places are accepted or reserved.',
          );
      }
      await this.log(tx, a, e.id, i.action, reason, {
        applicationId: app.id,
        offerId: offer?.id,
      });
      const [team] = await tx
        .select()
        .from(s.teams)
        .where(eq(s.teams.id, app.teamId));
      await tx.insert(s.notifications).values({
        userId: team.ownerId,
        gameId: e.gameId,
        tournamentId: e.id,
        teamId: team.id,
        type: `admission.${i.action}`,
        payload: { applicationId: app.id, reason },
        essential: true,
        dedupeKey: randomUUID(),
      });
      return { message: 'Admission decision recorded.' };
    });
  }
}
