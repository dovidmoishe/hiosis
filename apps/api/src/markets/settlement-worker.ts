// Dedicated Devnet worker. The web/API processes never load the settlement keys.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { Keypair } from '@solana/web3.js';
import { Client } from 'pg';
import { databaseConfig } from '../../lib/db/config';
import { DatabaseService } from '../../lib/db/database.service';
import { PrizePaymentWorker } from './prize-payments';
import { OpeningWorker } from './opening-worker';
import { OpeningChain } from './opening-chain';
import { CLOSE_CHANNEL, MarketsService } from './markets.service';
import { MarketClient, marketConnection, withTimeout } from './client';
import { MarketSettlement, settlementConfig } from './settlement';

function signer(name: string, path: string) {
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
const uuid = /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Devnet worker only');
  const config = settlementConfig();
  const creator = signer('MARKET_CREATOR_KEY_FILE', config.creatorKeyFile);
  const reviewer = signer('MARKET_REVIEWER_KEY_FILE', config.reviewerKeyFile);
  const rpc = marketConnection(config.rpcUrl, 'finalized');
  if (
    (await withTimeout(rpc.getGenesisHash())) !==
      'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' ||
    creator.publicKey.equals(reviewer.publicKey) ||
    !creator.publicKey.equals(config.creator)
  )
    throw new Error('Invalid Devnet settlement configuration');
  const chain = new MarketClient(
    rpc,
    config.program,
    creator.publicKey,
    config.mint,
  );
  const database = new DatabaseService();
  const markets = new MarketsService(database);
  const opening = new OpeningWorker(
    database,
    markets,
    new OpeningChain(chain, creator, reviewer.publicKey),
  );
  const settlement = new MarketSettlement(
    database,
    markets,
    chain,
    creator,
    reviewer,
  );
  const prizes = new PrizePaymentWorker(database, chain, creator, reviewer);
  let stopping = false;
  process.once('SIGTERM', () => {
    stopping = true;
  });
  process.once('SIGINT', () => {
    stopping = true;
  });
  // Close passes run one at a time; MarketsService.closeNow wakes one early.
  let closing = Promise.resolve();
  const close = (ids?: string[]) =>
    (closing = closing
      .then(() => settlement.closePass(ids))
      .catch((error) =>
        console.error(
          'Market close pass failed',
          error instanceof Error ? error.message : 'failed',
        ),
      ));
  let listener: Client | undefined;
  const listen = async () => {
    if (listener || process.argv.includes('--once')) return;
    const client = new Client(databaseConfig());
    client.on('error', () => {
      if (listener === client) listener = undefined;
      void client.end().catch(() => undefined);
    });
    client.on('notification', ({ payload }) => {
      if (payload && uuid.test(payload)) void close([payload]);
    });
    try {
      await client.connect();
      await client.query(`listen ${CLOSE_CHANNEL}`);
      listener = client;
    } catch {
      console.error('Market close notifications unavailable; polling only');
      await client.end().catch(() => undefined);
    }
  };
  const guarded = async (label: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      console.error(label, error instanceof Error ? error.message : 'failed');
    }
  };
  try {
    do {
      await listen();
      // Close first so a slow opening or settlement never delays it.
      await close();
      if (!stopping)
        await guarded('Lineup preparation retry', () =>
          markets.prepareLineups(),
        );
      if (!stopping)
        await guarded('Market opening retry', () => opening.tick());
      if (!stopping) await settlement.settlePass(() => stopping);
      if (!stopping)
        await guarded('Tournament payout retry', () => prizes.tick());
      if (!stopping && !process.argv.includes('--once'))
        await new Promise((resolve) => setTimeout(resolve, 15000));
    } while (!stopping && !process.argv.includes('--once'));
  } finally {
    await closing;
    await settlement.drain();
    await listener?.end().catch(() => undefined);
    await database.onApplicationShutdown();
  }
}
void main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : 'Settlement worker failed',
  );
  process.exitCode = 1;
});
