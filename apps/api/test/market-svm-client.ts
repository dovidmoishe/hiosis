// Transport adapter for the compiled-program cross-language test. Account bytes,
// blockhashes and post-trade balances come from LiteSVM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prizeTransaction } from '../src/markets/prize-payments';
import { fundingTransaction } from '../src/markets/opening-chain';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { MarketClient } from '../src/markets/client';
interface Input {
  mode?: 'fund' | 'prize' | 'claim';
  owners?: Record<string, string>;
  reviewer?: string;
  program: string;
  creator: string;
  mint: string;
  trader: string;
  blockhash: string;
  accounts: Record<string, string>;
  fixture: string;
  tournament: string;
  teams: string[];
  wallets: string[];
  expiry: string;
  direction: 'buy' | 'sell';
  side: 'yes' | 'no';
  gross: string;
}
async function run() {
  const input = JSON.parse(readFileSync(0, 'utf8')) as Input;
  const rpc = new Connection('http://localhost:8899', {
    fetch: (_url, opts) => {
      const req = JSON.parse(
        String((opts as { body?: string } | undefined)?.body),
      ) as {
        method: string;
        id: string;
        params: [string[]];
      };
      const ctx = { slot: 17 };
      let result: unknown;
      if (req.method === 'getMultipleAccounts') {
        result = {
          context: ctx,
          value: req.params[0].map((k) =>
            input.accounts[k]
              ? {
                  owner: input.owners?.[k] ?? input.program,
                  lamports: 10_000_000,
                  executable: false,
                  data: [input.accounts[k], 'base64'],
                  rentEpoch: 0,
                }
              : null,
          ),
        };
      } else {
        assert.equal(req.method, 'getLatestBlockhash');
        result = {
          context: ctx,
          value: { blockhash: input.blockhash, lastValidBlockHeight: 500 },
        };
      }
      return Promise.resolve(
        new Response(JSON.stringify({ id: req.id, jsonrpc: '2.0', result })),
      );
    },
  });
  const client = new MarketClient(
    rpc,
    new PublicKey(input.program),
    new PublicKey(input.creator),
    new PublicKey(input.mint),
  );
  if (input.mode === 'claim') {
    const { transaction, amount } = await client.claimTransaction(
      input,
      new PublicKey(input.trader),
    );
    process.stdout.write(
      JSON.stringify({
        tx: transaction
          .serialize({ requireAllSignatures: false })
          .toString('base64'),
        amount: amount.toString(),
      }),
    );
    return;
  }
  if (input.mode === 'prize') {
    const tx = prizeTransaction(
      client,
      new PublicKey(input.reviewer!),
      client.addresses(input.fixture, input.tournament).pool[0],
      input.fixture,
      input.teams.map((team, i) => ({
        team,
        position: i + 1,
        wallet: input.wallets[i],
      })),
    );
    tx.recentBlockhash = input.blockhash;
    process.stdout.write(
      JSON.stringify({
        tx: tx.serialize({ requireAllSignatures: false }).toString('base64'),
      }),
    );
    return;
  }
  if (input.mode === 'fund') {
    const outcomes = [Keypair.generate(), Keypair.generate()];
    const tx = fundingTransaction(
      client,
      input,
      new PublicKey(input.reviewer!),
      Number(input.expiry),
      300,
      2_000_000,
      outcomes,
    );
    tx.recentBlockhash = input.blockhash;
    tx.partialSign(...outcomes);
    process.stdout.write(
      JSON.stringify({
        tx: tx.serialize({ requireAllSignatures: false }).toString('base64'),
        mints: outcomes.map((k) => k.publicKey.toBase58()),
      }),
    );
    return;
  }
  await assert.rejects(
    client.read({ ...input, wallets: [...input.wallets].reverse() }),
    /binding mismatch/,
  );
  const live = await client.read(input);
  assert.ok(live);
  const position = await client.position(
    live.state.mints,
    live.slot,
    new PublicKey(input.trader),
  );
  const { transaction, price } = await client.tradeTransaction(
    input,
    new PublicKey(input.trader),
    {
      direction: input.direction,
      side: input.side,
      gross: BigInt(input.gross),
    },
    input.direction === 'buy' ? 1n : (1n << 64n) - 1n,
    BigInt(input.expiry),
  );
  process.stdout.write(
    JSON.stringify({
      tx: transaction
        .serialize({ requireAllSignatures: false })
        .toString('base64'),
      position,
      tokens: String(price.tokens),
      cash: String(price.cash),
    }),
  );
}
void run();
