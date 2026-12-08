# Hiosis

**by Immortalz Gaming** · *Same games. Bigger possibilities.*

Hiosis turns any game into an esports event. Organisers run the tournament, fans watch the match live, and every knockout fixture gets its own prediction market on Solana. The twist: the players share in the trading fees. If your team wins, you get paid by the people who watched you play.

**Watch the demo:** [Ember Cup video](demo/riftfall/ember-cup.mp4). A fan backs a fighter, the match streams live, the game reports the winner and everyone is paid out on Solana Devnet.

**On-chain:** the program is live on Devnet at [`HHKpj5gBbYT4WVbrXfo9Pj4jGVNfLa1XrLsEM4MDZ6aB`](https://explorer.solana.com/address/HHKpj5gBbYT4WVbrXfo9Pj4jGVNfLa1XrLsEM4MDZ6aB?cluster=devnet). Every trade and payout from the demo is listed in [devnet-receipts.json](demo/riftfall/devnet-receipts.json).

## Built during the hackathon

Hiosis started as a tournament platform before this hackathon. Between November 19 and December 2 we built the base: accounts, teams, tournaments, brackets, match scheduling, staff-verified results and live match pages.

Everything to do with prediction markets was built during the hackathon, from December 5 to December 8:

- **The Solana program** (`programs/fixture-market/`): YES/NO markets for each knockout fixture, trading on a price curve, result review by an independent reviewer, payouts to winners, refunds when a match is cancelled, splitting fees among the winning team's players, and the tournament prize pool.
- **Market backend:** opening markets for each fixture, building transactions for fans to sign, settling markets from verified results, and paying out the prize pool to ranked teams.
- **Trading on the match page:** the trade ticket, a full trader view, wallet checks, claims and refunds, and live positions and payouts.
- **Games that report their own results:** a game server can post a signed winner or draw. Hiosis publishes the result automatically and keeps the market closed through a replay.
- **Riftfall and the Ember Cup demo:** a small fighting game built for the demo, the recorded fixture and its Devnet receipts.
- **Polish and hardening:** a redesign of the tournament and player pages, private team chat, guides for game partners, and fixes from a full code review: slippage protection, settlement after a draw changes, prompt market closing, signed game results and safer background jobs.

Open-source components we built on include Pinocchio, LiteSVM, Next.js, NestJS, Drizzle ORM, LiveKit and Fumadocs. Sign-in and embedded wallets use Turnkey.

## The problem

Fans love picking winners, but those picks usually happen on a separate betting site, and the players they're betting on never see a cent. Small tournaments also struggle to fund prize pools at all.

## What Hiosis does

- **Runs the tournament.** Organisers publish events, accept teams, draw brackets, schedule matches and assign staff to referee and verify results.
- **Streams the match.** Staff broadcast the game to a public match page anyone can open with a link.
- **Opens a market on every knockout match.** Fans buy YES (team one advances) or NO (team two advances) right on the match page, using a wallet created for them at sign-up. No seed phrase, no browser extension.
- **Pays the players.** By default, half of every trading fee goes to the winning team and is split equally between the players who played. A tenth of that team share also grows the tournament's prize pool, which pays up to five top teams at the end.
- **Handles the messy cases.** If a match is cancelled, every trader gets their fees back and their tokens redeem at half price. If a match ends in a draw, trading stays closed until the replay.

## How a match plays out

1. A fixture is drawn, and a market opens with starting funds from the organiser.
2. Fans trade until the match starts. Each trade shows the price and fee before they confirm, and is protected against the price moving too far.
3. The match is played. Either staff verify the result, or the game itself reports the winner with a signed message.
4. The result is proposed on-chain, and after a short review window an independent reviewer confirms it.
5. Winners redeem their tokens for 1 Test USDC each, the winning team's players claim their share of the fees, and the prize pool pays out when the tournament ends.

## Why Solana

The payouts are tiny and frequent. In the demo, two players each claimed 0.00225 Test USDC and two ranked teams each received 0.00025. That only makes sense with Solana's low fees and fast finality. Collateral sits in program-owned accounts anyone can inspect, and every player claims their own share directly from the program.

## What's inside

| Part | What it is |
| --- | --- |
| `programs/fixture-market/` | The Solana program for markets and prize pools, written in Rust with Pinocchio. [Technical details](programs/fixture-market/README.md) |
| `apps/web/` | The website for fans, players, organisers and staff (Next.js) |
| `apps/api/` | The backend that runs tournaments, verifies results and settles markets (NestJS + PostgreSQL) |
| `demo/riftfall/` | Riftfall, a small browser fighting game that reports its own results to Hiosis. [How it connects](demo/riftfall/README.md) |

Sign-in and wallets use [Turnkey](https://www.turnkey.com/). Live streaming uses LiveKit. All money in the demo is Devnet Test USDC.

## Try it locally

You'll need Node.js 24, pnpm and PostgreSQL (or use the bundled database command below).

```sh
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
pnpm db:local    # in a separate terminal, then set DATABASE_URL's port to 55432 in apps/api/.env
pnpm build
pnpm local       # opens the app at http://localhost:4300
```

Public tournaments and match pages work straight away. To play Riftfall on its own, open http://localhost:4300/riftfall/index.html.

To sign in and trade, add your own Turnkey credentials and the Devnet market settings to `apps/api/.env`. Every setting is explained in [apps/api/.env.example](apps/api/.env.example).

## Tests

```sh
pnpm verify        # lint, type checks, tests and production builds
pnpm test:db       # database, worker and market settlement tests
```

The Solana program has its own Rust and Python test suites. See [the program README](programs/fixture-market/README.md#local-verification). CI runs everything on every push.
