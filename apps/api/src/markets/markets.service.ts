import { closeFixtureMarkets } from './close';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import { openingTerms, openingNotice } from './opening-worker';
import { lineupCommitment } from './lineup';
import { fixtureLineupPayouts } from '../../lib/db/schema';
import { publicEventVisible } from '../public/visibility';
import {
  MarketClient,
  marketConnection,
  quote,
  TradeUnavailable,
  type Order,
} from './client';

type Db = Pick<DatabaseService['db'], 'execute'>;

const publicParticipants = sql`from matches m join tournaments t on t.id=m.tournament_id
join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id
join stages st on st.id=m.stage_id join match_participants mp on mp.match_id=m.id
join entries e on e.id=mp.entry_id join teams tm on tm.id=e.team_id`;
const drawn = sql`st.format='single_elimination'
and exists(select 1 from draw_slots ds join draw_revisions dr on dr.id=ds.draw_revision_id
where ds.match_id=m.id and dr.published_at is not null and dr.superseded_at is null)`;
const eligible = sql`${drawn} and ${publicEventVisible}`;
// Requires aliases m (matches) and t (tournaments).
export const acceptingTrades = sql`(m.state in ('scheduled','awaiting_attendance') and m.started_at is null and m.scheduled_at>now() and t.state not in ('cancelled','archived','completed')) is true`;
export { CLOSE_CHANNEL } from './close';
function jsonSafe<T>(value: T): unknown {
  return JSON.parse(
    JSON.stringify(value, (_, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  ) as unknown;
}
function client() {
  const {
    MARKET_RPC_URL,
    MARKET_PROGRAM_ID,
    MARKET_CREATOR,
    MARKET_TEST_USDC_MINT,
  } = process.env;
  if (
    !MARKET_RPC_URL ||
    !MARKET_PROGRAM_ID ||
    !MARKET_CREATOR ||
    !MARKET_TEST_USDC_MINT
  )
    throw new ServiceUnavailableException(
      'Devnet fixture markets are not configured',
    );
  return new MarketClient(
    marketConnection(MARKET_RPC_URL, 'confirmed'),
    new PublicKey(MARKET_PROGRAM_ID),
    new PublicKey(MARKET_CREATOR),
    new PublicKey(MARKET_TEST_USDC_MINT),
  );
}

@Injectable()
export class MarketsService {
  constructor(private readonly database: DatabaseService) {}
  private connection?: Promise<MarketClient>;
  private devnet() {
    this.connection ??= this.connect().catch(() => {
      this.connection = undefined;
      throw new ServiceUnavailableException(
        'Devnet fixture market connection unavailable',
      );
    });
    return this.connection;
  }
  private async connect() {
    const chain = client();
    if (
      (await chain.rpc.getGenesisHash()) !==
      'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
    )
      throw new Error('Unexpected Solana cluster');
    return chain;
  }
  async selectWallet(
    fixture: string,
    team: string,
    accountId: string,
    user: string,
  ) {
    return this.database.db.transaction(async (tx) => {
      const [participant] = (
        await tx.execute<{ id: string; owner: string }>(
          sql`select mp.id,tm.owner_id as owner ${publicParticipants} where m.id=${fixture} and tm.id=${team} and ${eligible} for update of m,mp,tm`,
        )
      ).rows;
      if (!participant)
        throw new NotFoundException('Published fixture participant not found');
      if (participant.owner !== user)
        throw new ForbiddenException('Team owner required');
      const [account] = (
        await tx.execute<{ address: string }>(
          sql`select a.address from wallet_accounts a join wallets w on w.id=a.wallet_id where a.id=${accountId} and w.user_id=${user} and w.state='ready' and a.chain_namespace='solana' and a.chain_reference='devnet' for share of a,w`,
        )
      ).rows;
      if (!account)
        throw new ForbiddenException(
          'Use a ready Devnet wallet belonging to the team owner',
        );
      try {
        if (new PublicKey(account.address).toBase58() !== account.address)
          throw new Error();
      } catch {
        throw new ConflictException('Invalid wallet address');
      }
      const [prior] = (
        await tx.execute<{ id: string }>(
          sql`select wallet_account_id as id from fixture_payout_wallets where participant_id=${participant.id}`,
        )
      ).rows;
      if (prior && prior.id !== accountId)
        throw new ConflictException('Fixture payout wallet already selected');
      if (prior) return { team, fixture, address: account.address };
      const payout = await this.freezeLineup(tx, fixture, participant.id, team);
      return { team, fixture, address: payout };
    });
  }
  async prepareLineups() {
    const candidates = await this.database.db.execute<{ fixture: string }>(sql`
      select m.id as fixture ${publicParticipants}
      where ${eligible} and m.state in ('scheduled','awaiting_attendance') and m.scheduled_at>now()
      and exists(select 1 from market_automation ma where ma.tournament_id=m.tournament_id and ma.enabled)
      and not exists(select 1 from fixture_lineup_payouts l where l.participant_id=mp.id)
      and not exists(select 1 from fixture_payout_wallets w where w.participant_id=mp.id)
      group by m.id order by m.id`);
    for (const { fixture } of candidates.rows) {
      try {
        await this.database.db.transaction(async (tx) => {
          const participants = await tx.execute<{
            id: string;
            team: string;
          }>(sql`
            select mp.id,tm.id as team ${publicParticipants}
            where m.id=${fixture} and ${eligible} and m.state in ('scheduled','awaiting_attendance') and m.scheduled_at>now()
            order by mp.position for update of m,mp`);
          if (participants.rows.length !== 2) return;
          for (const p of participants.rows) {
            const legacy = await tx.execute(
              sql`select 1 from fixture_payout_wallets where participant_id=${p.id}`,
            );
            if (!legacy.rows.length)
              await this.freezeLineup(tx, fixture, p.id, p.team);
          }
        });
      } catch (error) {
        // Wallet provisioning may finish after the draw is published.
        if (!(error instanceof ConflictException)) throw error;
      }
    }
  }
  private async freezeLineup(
    tx: Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0],
    fixture: string,
    participant: string,
    team: string,
  ) {
    const previous = await tx.execute<{ authority: string }>(
      sql`select authority from fixture_lineup_payouts where participant_id=${participant}`,
    );
    if (previous.rows[0]) return previous.rows[0].authority;
    const future = await tx.execute(
      sql`select id from matches where id=${fixture} and state in ('scheduled','awaiting_attendance') and started_at is null and scheduled_at>now()`,
    );
    if (!future.rows.length)
      throw new ConflictException(
        'Set the fee lineup before the scheduled match starts',
      );

    const players = await tx.execute<{
      wallet: string | null;
      name: string;
      size: number;
    }>(sql`
      select v.lineup_size as size,a.address as wallet,r.display_name_snapshot as name from match_lineups l
      join roster_players r on r.id=l.roster_player_id join roster_snapshots rs on rs.id=l.roster_id and rs.locked_at is not null
      join rule_versions v on v.id=rs.rule_version_id
      left join lateral (select wa.address from wallet_accounts wa join wallets w on w.id=wa.wallet_id
        where w.user_id=r.user_id and w.purpose='embedded_identity' and w.state='ready' and wa.chain_namespace='solana' and wa.chain_reference='devnet'
        order by wa.created_at,wa.id limit 1) a on true
      where l.participant_id=${participant} order by r.user_id`);
    if (
      !players.rows.length ||
      players.rows.length !== players.rows[0].size ||
      players.rows.some((p) => !p.wallet) ||
      new Set(players.rows.map((p) => p.wallet)).size !== players.rows.length
    )
      throw new ConflictException(
        'Each locked lineup player needs a distinct ready Devnet wallet',
      );
    const members = players.rows.map((p) => ({
      wallet: p.wallet!,
      name: p.name,
    }));
    const chain = client();
    const market = PublicKey.findProgramAddressSync(
      [
        Buffer.from('market'),
        chain.creator.toBuffer(),
        Buffer.from(fixture.replaceAll('-', ''), 'hex'),
      ],
      chain.program,
    )[0];
    const { authority } = lineupCommitment(
      chain.program,
      market,
      team,
      members.map((p) => p.wallet),
    );
    await tx.insert(fixtureLineupPayouts).values({
      participantId: participant,
      authority: authority.toBase58(),
      members,
    });
    return authority.toBase58();
  }
  // Asks the settlement worker to close the fixture's market now. Inside a
  // transaction the notification is delivered only after commit.
  async closeNow(matchId: string, db: Db = this.database.db) {
    await closeFixtureMarkets(db, [matchId]);
  }
  // A funded market keeps the teams and wallets it was funded with, even after
  // the draw is replaced or a payout wallet changes. Trading additionally
  // requires the current published draw to still match those terms.
  async market(
    fixture: string,
    chain: MarketClient,
    db: Db = this.database.db,
  ) {
    return (
      (await this.funded(fixture, chain, db)) ?? {
        binding: await this.binding(fixture, db),
        live: null,
      }
    );
  }
  async funded(
    fixture: string,
    chain: MarketClient,
    db: Db = this.database.db,
    visible = true,
  ) {
    const [match] = (
      await db.execute<{
        tournament: string;
        matchState: string;
        acceptingTrades: boolean;
      }>(sql`select m.tournament_id as tournament,m.state as "matchState",${acceptingTrades} as "acceptingTrades"
      from matches m join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id
      where m.id=${fixture} ${visible ? sql`and ${publicEventVisible}` : sql``}`)
    ).rows;
    if (!match)
      throw new NotFoundException('Published knockout fixture not found');
    let live: Awaited<ReturnType<MarketClient['readMarket']>>;
    try {
      live = await chain.readMarket(fixture.toLowerCase(), match.tournament);
    } catch {
      throw new ServiceUnavailableException(
        'Unable to verify fixture market against Solana',
      );
    }
    if (!live) return null;
    const teams = live.state.teams;
    const rows = (
      await db.execute<{
        team: string;
        position: number;
        members: { wallet: string; name: string }[] | null;
        drawn: boolean;
      }>(sql`select tm.id as team,mp.position,lp.members,(${drawn}) is true as drawn
      from matches m join stages st on st.id=m.stage_id join match_participants mp on mp.match_id=m.id
      join entries e on e.id=mp.entry_id join teams tm on tm.id=e.team_id
      left join fixture_lineup_payouts lp on lp.participant_id=mp.id
      where m.id=${fixture} order by mp.position`)
    ).rows;
    const current =
      rows.length === 2 &&
      rows.every(
        (r, i) => r.drawn && r.position === i + 1 && r.team === teams[i],
      );
    return {
      binding: {
        fixture: fixture.toLowerCase(),
        tournament: match.tournament,
        teams,
        lineups: teams.map(
          (t) => rows.find((r) => r.team === t)?.members ?? null,
        ),
        wallets: live.state.wallets.map((w) => w.toBase58()),
        matchState: match.matchState,
        acceptingTrades: match.acceptingTrades && current,
      },
      live,
    };
  }
  async binding(fixture: string, db: Db = this.database.db) {
    const rows = (
      await db.execute<{
        tournament: string;
        team: string;
        position: number;
        members: { wallet: string; name: string }[] | null;
        address: string | null;
        matchState: string;
        acceptingTrades: boolean;
      }>(sql`select m.tournament_id as tournament,tm.id as team,mp.position,coalesce(lp.authority,a.address) as address,lp.members,m.state as "matchState", ${acceptingTrades} as "acceptingTrades" ${publicParticipants}
   left join fixture_lineup_payouts lp on lp.participant_id=mp.id left join fixture_payout_wallets fw on fw.participant_id=mp.id left join wallet_accounts a on a.id=fw.wallet_account_id
   where m.id=${fixture} and ${eligible} order by mp.position`)
    ).rows;
    if (!rows.length)
      throw new NotFoundException('Published knockout fixture not found');
    if (
      rows.length !== 2 ||
      rows[0].position !== 1 ||
      rows[1].position !== 2 ||
      rows.some((r) => !r.address)
    )
      throw new ConflictException(
        'Two confirmed fixture teams and payout wallets required',
      );
    return {
      fixture: fixture.toLowerCase(),
      tournament: rows[0].tournament,
      teams: rows.map((r) => r.team),
      lineups: rows.map((r) => r.members),
      wallets: rows.map((r) => r.address!),
      matchState: rows[0].matchState,
      acceptingTrades: rows[0].acceptingTrades,
    };
  }
  private async load(id: string) {
    const visible = await this.database.db.execute(
      sql`select 1 from matches m join tournaments t on t.id=m.tournament_id join games g on g.id=t.game_id left join organisations o on o.id=t.organisation_id
      where m.id=${id} and ${publicEventVisible}`,
    );
    if (!visible.rows.length)
      throw new NotFoundException('Published knockout fixture not found');
    const chain = await this.devnet();
    const { binding, live } = await this.market(id, chain);
    const {
      market: [address],
      pool: [pool],
    } = chain.addresses(binding.fixture, binding.tournament);
    return { binding, chain, address, pool, live };
  }
  async inspect(id: string) {
    const terms = await openingTerms(this.database.db, id);
    const notice = openingNotice(terms);
    let loaded: Awaited<ReturnType<typeof this.load>>;
    try {
      loaded = await this.load(id);
    } catch (error) {
      if (
        notice &&
        (error instanceof ConflictException ||
          error instanceof NotFoundException)
      )
        return {
          teams: [],
          state: null,
          acceptingTrades: false,
          opening: notice,
        };
      throw error;
    }
    const { binding, address, pool, live } = loaded;
    const reserved =
      !live &&
      notice &&
      (
        await this.database.db.execute(
          sql`select 1 from fixture_funding where match_id=${id} and signed_transaction is not null`,
        )
      ).rows.length;
    const replayRequired =
      live?.state.phase === 'closed' &&
      ['in_progress', 'awaiting_results'].includes(binding.matchState) &&
      (
        await this.database.db.execute(
          sql`select 1 from audit_events where resource_id=${id}
          and resource_type='match' and action='game.finish' and after->>'status'='replay_required' limit 1`,
        )
      ).rows.length > 0;
    return jsonSafe({
      ...binding,
      replayRequired,
      opening: live
        ? null
        : reserved
          ? { opensAt: terms.opensAt, message: 'Confirming market funding' }
          : notice,
      scheduleReview: !!(
        live &&
        terms &&
        Number(live.state.cutoff) !== terms.cutoff
      ),
      lineups: binding.lineups.map(
        (members) => members?.map(({ name }) => ({ name })) ?? null,
      ),
      address,
      pool,
      network: 'devnet',
      state: live?.state ?? null,
      prizes: live?.prizes ?? null,
      slot: live?.slot ?? null,
    });
  }
  async tradeQuote(id: string, order: Order) {
    const { binding, live } = await this.load(id);
    if (
      !live ||
      live.state.phase !== 'open' ||
      !binding.acceptingTrades ||
      live.state.cutoff <= BigInt(Math.floor(Date.now() / 1000))
    )
      throw new ConflictException('Fixture market is not open');
    try {
      return jsonSafe({
        ...quote(live.state.reserves, live.state.feeBps, order),
        slot: live.slot,
      });
    } catch {
      throw new BadRequestException(
        'Amount exceeds available liquidity or program limits',
      );
    }
  }
  private async wallet(user: string, accountId: string) {
    const [wallet] = (
      await this.database.db.execute<{ address: string }>(
        sql`select a.address from wallet_accounts a join wallets w on w.id=a.wallet_id where a.id=${accountId} and w.user_id=${user} and w.state='ready' and a.chain_namespace='solana' and a.chain_reference='devnet'`,
      )
    ).rows;
    if (!wallet) throw new ForbiddenException('Ready Devnet wallet required');
    return wallet;
  }
  async position(id: string, user: string, accountId: string) {
    const wallet = await this.wallet(user, accountId);
    const { chain, live, binding } = await this.load(id);
    if (!live) throw new ConflictException('Market has not opened');
    const holder = new PublicKey(wallet.address);
    try {
      const balances = await chain.position(
        live.state.mints,
        live.slot,
        holder,
      );
      const side = live.state.outcome;
      if (live.state.phase !== 'settled') return balances;
      const members =
        side === 'yes' || side === 'no'
          ? binding.lineups[side === 'yes' ? 0 : 1]
          : null;
      const share =
        members && live.state.distributed
          ? await chain.teamShareQuote(
              live,
              binding,
              holder,
              members.map((m) => m.wallet),
            )
          : null;
      const payout =
        side === 'void'
          ? BigInt(balances.yes) / 2n +
            BigInt(balances.no) / 2n +
            (await chain.refundableFees(live.market, holder, live.slot))
          : BigInt(side === 'yes' ? balances.yes : balances.no);
      return {
        ...balances,
        payout: payout.toString(),
        playerShare: share?.amount.toString() ?? '0',
      };
    } catch {
      throw new ServiceUnavailableException(
        'Wallet balances are temporarily unavailable',
      );
    }
  }
  async claim(id: string, user: string, accountId: string, teamShare = false) {
    const wallet = await this.wallet(user, accountId);
    const chain = await this.devnet();
    const { binding, live } = await this.market(id, chain);
    try {
      const holder = new PublicKey(wallet.address);
      let prepared: Awaited<ReturnType<MarketClient['claimTransaction']>>;
      if (teamShare) {
        const lineup = binding.lineups[live?.state.outcome === 'yes' ? 0 : 1];
        if (!lineup)
          throw new TradeUnavailable('This fixture has no player fee split');
        prepared = await chain.teamClaimTransaction(
          binding,
          holder,
          lineup.map((p) => p.wallet),
        );
      } else prepared = await chain.claimTransaction(binding, holder);
      const { amount, transaction, lastValidBlockHeight } = prepared;
      return {
        amount: amount.toString(),
        lastValidBlockHeight,
        transaction: transaction
          .serialize({ requireAllSignatures: false })
          .toString('base64'),
      };
    } catch (error) {
      if (error instanceof TradeUnavailable)
        throw new ConflictException(error.message);
      throw new ServiceUnavailableException(
        'Unable to prepare the Devnet claim',
      );
    }
  }
  async prepare(
    id: string,
    user: string,
    accountId: string,
    order: Order,
    limit: bigint,
    expiry: bigint,
  ) {
    const wallet = await this.wallet(user, accountId);
    const chain = await this.devnet();
    const { binding } = await this.market(id, chain);
    if (!binding.acceptingTrades)
      throw new ConflictException('Fixture is no longer scheduled');
    try {
      const { transaction, price, slot, lastValidBlockHeight } =
        await chain.tradeTransaction(
          binding,
          new PublicKey(wallet.address),
          order,
          limit,
          expiry,
        );
      return jsonSafe({
        transaction: transaction
          .serialize({ requireAllSignatures: false })
          .toString('base64'),
        price,
        slot,
        lastValidBlockHeight,
      });
    } catch (error) {
      if (error instanceof TradeUnavailable)
        throw new ConflictException(error.message);
      if (error instanceof RangeError)
        throw new BadRequestException('Order exceeds program limits');
      throw new ServiceUnavailableException(
        'Unable to verify or prepare the Solana transaction',
      );
    }
  }
}
