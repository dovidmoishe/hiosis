// Dedicated Devnet worker. The web/API processes never load the settlement keys.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import { PrizePaymentWorker } from './prize-payments';
import { OpeningWorker } from './opening-worker';
import { OpeningChain } from './opening-chain';
import { MarketsService } from './markets.service';
import { MarketClient, meta, createAta, ata, TOKEN } from './client';

function signer(name: string) {
  const path = process.env[name];
  if (!path) throw new Error('Missing ' + name);
  const bytes: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    !bytes.every(
      (b) => typeof b === 'number' && Number.isInteger(b) && b >= 0 && b <= 255,
    )
  )
    throw new Error('Invalid signer file for ' + name);
  return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
}
async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Devnet worker only');
  const creator = signer('MARKET_CREATOR_KEY_FILE');
  const reviewer = signer('MARKET_REVIEWER_KEY_FILE');
  const rpc = new Connection(process.env.MARKET_RPC_URL!, 'finalized');
  if (
    (await rpc.getGenesisHash()) !==
      'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' ||
    creator.publicKey.equals(reviewer.publicKey) ||
    creator.publicKey.toBase58() !== process.env.MARKET_CREATOR
  )
    throw new Error('Invalid Devnet settlement configuration');
  const chain = new MarketClient(
    rpc,
    new PublicKey(process.env.MARKET_PROGRAM_ID!),
    creator.publicKey,
    new PublicKey(process.env.MARKET_TEST_USDC_MINT!),
  );
  const database = new DatabaseService();
  const markets = new MarketsService(database);
  const opening = new OpeningWorker(
    database,
    markets,
    new OpeningChain(chain, creator, reviewer.publicKey),
  );
  const prizes = new PrizePaymentWorker(database, chain, creator, reviewer);
  let stopping = false;
  process.once('SIGTERM', () => {
    stopping = true;
  });
  process.once('SIGINT', () => {
    stopping = true;
  });
  try {
    do {
      await markets.prepareLineups();
      await opening.tick();
      const candidates = await database.db.execute<{ id: string }>(sql`
        select m.id from matches m where (m.started_at is not null or m.scheduled_at <= now() or m.state not in ('scheduled','awaiting_attendance'))
        and (select count(*) from match_participants p where p.match_id=m.id and (exists(select 1 from fixture_payout_wallets w where w.participant_id=p.id) or exists(select 1 from fixture_lineup_payouts l where l.participant_id=p.id)))=2
        and not exists(select 1 from audit_events a where a.resource_id=m.id and a.action='market.distributed')`);
      for (const { id } of candidates.rows) {
        if (stopping) break;
        try {
          await database.db.transaction(async (tx) => {
            // Result verification and appeals also lock this match before writing.
            await tx.execute(
              sql`select id from matches where id=${id} for update`,
            );
            const binding = await markets.binding(id, tx);
            if (binding.acceptingTrades) return;
            const live = await chain.read(binding);
            if (!live || !live.state.reviewer.equals(reviewer.publicKey))
              return;
            const s = live.state;
            const ix = (
              actor: PublicKey,
              data: Buffer,
              rest: ReturnType<typeof meta>[] = [],
            ) =>
              new TransactionInstruction({
                programId: chain.program,
                keys: [
                  meta(live.market, true),
                  meta(actor, false, true),
                  ...rest,
                ],
                data,
              });
            const send = (
              instructions: TransactionInstruction[],
              review = false,
            ) =>
              sendAndConfirmTransaction(
                rpc,
                new Transaction({ feePayer: creator.publicKey }).add(
                  ...instructions,
                ),
                review ? [creator, reviewer] : [creator],
                { commitment: 'finalized' },
              );
            let action: string;
            let signature: string | null = null;
            if (s.phase === 'settled') {
              if (s.outcome !== 'yes' && s.outcome !== 'no') return;
              const winner = s.wallets[s.outcome === 'yes' ? 0 : 1];
              if (!s.distributed)
                signature = await send([
                  createAta(creator.publicKey, winner, s.collateral),
                  ix(creator.publicKey, Buffer.from([10]), [
                    meta(s.vault, true),
                    meta(ata(s.creator, s.collateral), true),
                    meta(ata(winner, s.collateral), true),
                    meta(TOKEN),
                    meta(live.pool, true),
                    meta(live.prizes.vault, true),
                  ]),
                ]);
              action = 'distributed';
            } else if (['funded', 'open', 'paused'].includes(s.phase)) {
              signature = await send([ix(creator.publicKey, Buffer.from([3]))]);
              action = 'closed';
            } else {
              const verified = await tx.execute<{
                revision: number;
                position: number;
              }>(sql`
                select r.revision,p.position from result_revisions r join matches m on m.id=r.match_id
                join rule_versions v on v.id=r.rule_version_id join stages st on st.id=m.stage_id
                join result_scores rs on rs.result_revision_id=r.id join match_participants p on p.id=rs.participant_id and p.match_id=m.id
                where r.match_id=${id} and m.state='completed' and r.state='verified' and r.verified_by is not null
                and st.state not in ('paused','cancelled') and rs.outcome='win'
                and coalesce((v.rules->>'appealMinutes')::int,30)>=1
                and now() >= r.verified_at + make_interval(mins=>coalesce((v.rules->>'appealMinutes')::int,30))
                and not exists(select 1 from disputes d where d.tournament_id=r.tournament_id and d.state in ('open','under_review','escalated'))
                and not exists(select 1 from result_revisions newer where newer.match_id=m.id and newer.revision>r.revision and newer.state<>'rejected')`);
              const result =
                verified.rows.length === 1 ? verified.rows[0] : null;
              const side =
                result?.position === 1
                  ? 'yes'
                  : result?.position === 2
                    ? 'no'
                    : null;
              if (!result || !side) return;
              const revision = BigInt(result.revision);
              const payload = (tag: number) => {
                const b = Buffer.alloc(10);
                b[0] = tag;
                b[1] = side === 'yes' ? 0 : 1;
                b.writeBigUInt64LE(revision, 2);
                return b;
              };
              if (revision > s.revision) {
                const instructions =
                  s.phase === 'proposed'
                    ? [ix(reviewer.publicKey, Buffer.from([7]))]
                    : [];
                instructions.push(ix(creator.publicKey, payload(6)));
                signature = await send(instructions, instructions.length > 1);
                action = 'proposed';
              } else if (
                s.phase === 'proposed' &&
                s.revision === revision &&
                s.outcome === side &&
                BigInt(Math.floor(Date.now() / 1000)) >= s.reviewUntil
              ) {
                signature = await send(
                  [ix(reviewer.publicKey, payload(8))],
                  true,
                );
                action = 'finalized';
              } else return;
            }
            await tx.execute(sql`insert into audit_events(actor_kind,tournament_id,action,resource_type,resource_id,request_id,reason,after)
              values('system',${binding.tournament},${'market.' + action},'match',${id},${randomUUID()},'Devnet settlement reconciliation',${JSON.stringify({ signature, market: live.market.toBase58() })}::jsonb)`);
          });
        } catch (error) {
          console.error(
            'Settlement retry',
            id,
            error instanceof Error ? error.message : 'failed',
          );
        }
      }
      if (!stopping) await prizes.tick();
      if (!stopping && !process.argv.includes('--once'))
        await new Promise((resolve) => setTimeout(resolve, 15000));
    } while (!stopping && !process.argv.includes('--once'));
  } finally {
    await database.onApplicationShutdown();
  }
}
void main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : 'Settlement worker failed',
  );
  process.exitCode = 1;
});
