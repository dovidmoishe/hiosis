# Fixture market program

A Pinocchio program for two-team knockout fixtures. One side advances. A settled winning token redeems for 1 Test USDC. Amounts use six decimals. Seed size, trading fee, winning-team share, cutoff and challenge duration are chosen per fixture at funding. The example values in the tests are fixtures.

## Read the code

1. `src/model.rs` defines the Borsh instruction ABI, stored market fields, pricing and payout math.
2. `src/lib.rs` validates and funds a market. `src/trading.rs` executes trades and records each wallet's refundable fees.
3. `src/lifecycle.rs` controls trading and the result review. `src/settlement.rs` burns tokens and distributes collateral and fees.
4. `tests/lifecycle.py` constructs transactions and checks the compiled program with SPL Token in LiteSVM.

## Accounts and quotes

The market address is the canonical PDA derived from `["market", creator pubkey, fixture UUID bytes]`. The official client must pin the Hiosis creator, program ID and Test USDC mint for its cluster. Market creation is namespaced by creator. Pass UUIDs as the 16 bytes in their displayed hex order. Team IDs and matching payout wallet owners are written in YES, NO order and fixed at funding.

The creator provisions two distinct, empty classic SPL mints with six decimals, the market PDA as mint authority and no freeze authority. The collateral vault is a classic SPL account owned by the market PDA with no delegate or close authority. Funding transfers the seed from the creator and records equal virtual YES and NO reserves. The fee liability and collateral backing are accounted separately inside that vault.

Each unit of collateral backs a pair. Inventory belonging to the pool is tracked as two integer reserves. Tokens held outside the pool are transferable SPL tokens. Buys mint the purchased side and sells burn it. For each side, the virtual reserve plus its circulating supply equals the seed plus net trade collateral before fees, assuming holders have not voluntarily burned tokens. A holder's independent burn forfeits its claim. Raw SPL transfers do not change volume.

Given reserves Y and N, the marginal YES price is N / (Y + N). The NO price is its complement. Call `quote` for execution amounts. On a buy, gross is the collateral entering the curve, and the wallet pays gross plus fee. On a sell, gross is the exact collateral leaving the curve, the program burns the quoted token amount, and the wallet receives gross minus fee. Both use expiry timestamps and signed slippage limits. The curve rounds reserve requirements up. Fees and team shares round down to the collateral base unit. Volume adds gross once after each successful trade on either side.

## Instruction accounts

All instructions start with the writable market PDA and an actor. The table gives the remaining accounts in wire order. Include system and classic SPL Token programs where listed. Wallets pay transaction fees and applicable rent in SOL.

| Instruction | Actor | Remaining accounts |
| --- | --- | --- |
| Fund | Creator, writable signer | Collateral mint, creator cash (w), vault (w), YES mint, NO mint, system, token |
| Open, Pause | Creator signer | None |
| Close | Creator signer before cutoff, any signer at or after cutoff | None |
| Buy, Sell | Trader, writable signer | Vault (w), trader cash (w), selected mint (w), trader outcome account (w), fee receipt (w), system, token |
| Propose | Creator signer | None |
| Hold | Creator or reviewer signer | None |
| Finalize | Reviewer signer | None |
| Redeem | Token holder signer | Vault (w), holder cash (w), selected mint (w), holder outcome account (w), token |
| Distribute | Anyone | Vault (w), creator cash (w), winning team cash (w), token |
| Refund | Fee-paying wallet (can be submitted by anyone) | Vault (w), fee-paying wallet cash (w), receipt (w), token |
| CloseReceipt | Original fee-paying wallet (w) | Receipt (w) |

The fee receipt is the canonical PDA derived from `["fees", market pubkey, trader pubkey]`. The first trade with a nonzero fee creates it at the trader's expense. After settlement, CloseReceipt returns its rent to that trader. A voided fixture requires any refund to be collected first. For a void distribution the team account slot is ignored. The settlement transfers pool inventory proceeds to the creator as sole liquidity provider. Distributing first or redeeming first uses the same entitlement.

## Fixture lifecycle

Funding starts at Funded. Open allows trades before cutoff. Pause suspends trades and permits reopening before cutoff. Close is irreversible. The program rejects trades at and after cutoff even before anyone submits Close. An organiser starting a fixture early must confirm Close first.

The creator proposes YES, NO or Void and a strictly increasing result revision once closed. Hold moves a proposal into review. A fresh proposal after review restarts the challenge clock. A distinct reviewer signs Finalize with the exact revision and outcome after the window. The settlement is final. An app worker must verify the authoritative fixture revision, confirmed match state and outstanding disputes before signing. The chain cannot read the tournament database.

A decisive result pays the winning side 1 per token and routes the team share of all trading fees to the mapped winning wallet. Void pays half per token and makes fees refundable to their original payers. Void payouts round down to the nearest millionth of a Test USDC per redemption, so fractional dust can remain. The creator receives the settled value of remaining pool reserves and, for a decisive result, the platform fee share.

## Local verification

Run from this directory with Rust, cargo-build-sbf, and a Python environment with `solders==0.27.1` installed.

    cargo test --locked
    cargo clippy --locked --all-targets -- -D warnings
    cargo build-sbf --arch v0
    python tests/lifecycle.py -v

The v0 build target is supported by the pinned LiteSVM runner. LiteSVM provisions wallets with local SOL, creates mints and token accounts using signed System and SPL Token instructions, and executes the compiled market program. Funding settings in these tests include a 1% fee, 50% team share and 1,000 Test USDC seed. The program sets no pricing policy defaults. The public Devnet deployment uses the same source built with `cargo build-sbf --arch v3`. Devnet disables new v0 deployments. The December 5, 2026 tournament payout upgrade is 117784 bytes with SHA-256 `6cb5657e805572057531b1f14bb40401ea970f951a22e70264d9e486eae8dc2f`. The finalized Devnet executable matched this binary byte for byte. [Upgrade transaction](https://explorer.solana.com/tx/5CKXbm6mAwHW8BrpRrKUaESuYqo1Bqbn9fVbLuFjg5gqBDQzJ1kBDi4xC1ZucZ9bwkW5hbw1VEUAuHSRDAEhgiUn?cluster=devnet) [Devnet program](https://explorer.solana.com/address/HHKpj5gBbYT4WVbrXfo9Pj4jGVNfLa1XrLsEM4MDZ6aB?cluster=devnet)

## Tournament grand prize

Create one prize pool for each official tournament using its 16-byte UUID and the official creator. The pool PDA seeds are `["prizes", creator pubkey, tournament UUID bytes]`. At creation the pool creator supplies five positive rank weights totaling 10,000 basis points and an independent reviewer. The Hiosis API sets these from `MARKET_PRIZE_SHARES_BPS` (equal 2,000 bp shares by default), together with `MARKET_FEE_BPS`, `MARKET_TEAM_SHARE_BPS` and `MARKET_REVIEW_SECONDS`. Publish these terms before funding fixtures.

| Instruction | First two accounts | Remaining accounts in order |
| --- | --- | --- |
| CreatePrizePool (13) | Pool (w), creator (w, signer) | Collateral mint, pool-owned SPL cash vault, system |
| FundTournament (14) | Market (w), creator (w, signer) | Same as Fund, followed by pool (w) |
| Distribute (10), tournament fixture | Market (w), any actor | Normal Distribute accounts, followed by bound pool (w), pool vault (w) |
| PayStandings (15) | Pool (w), creator signer | Reviewer signer, pool vault (w), one to five rank-ordered payout token accounts (w), token |

FundTournament registers one pending fixture. Distribution atomically deducts one tenth of the winning team's fee allocation (rounded down in base units), deposits it into the bound pool and clears the pending fixture. A void clears its pending fixture with zero contribution. Standalone v1 markets retain their original terms.

PayStandings transfers the entire vault in one transaction and closes the pool to new fixtures. It requires all registered fixtures to finish distribution. Both officials attest the tournament has completed and sign the published final snapshot UUID, one to five distinct ranked team IDs and their corresponding treasury wallet owners (unused trailing ID and wallet slots are zero-filled). The signing application must check the snapshot is current, outstanding disputes have closed, ties are resolved and team-wallet mappings are verified. The on-chain program cannot independently read application standings. With fewer than five ranked teams, only the corresponding leading weights participate. Each payout uses its weight divided by their sum. Any rounding remainder goes to first place. Direct SPL deposits made before payout are included in the prize; the vault cannot distribute deposits made after payout.

## NestJS fixture client

The API derives the official market and prize pool from the published knockout fixture and tournament UUIDs. Slot 1 maps to YES and slot 2 to NO. Before funding, each team owner selects a ready Turnkey Devnet account for that fixture. The selection is immutable and idempotent. Configure the four MARKET variables in the API environment with the deployed program, creator, Test USDC mint and a Devnet RPC. Run the versioned database migration.

Under `/api/v1/matches/:id/market`:

- POST `teams/:team/wallet` with the authenticated owner's `walletAccountId` from the account list on `auth/me`.
- GET the base path for verified team mappings, derived addresses and confirmed market/pool state. A missing market yields null state. Conflicting on-chain terms fail verification.
- GET `quote?side=yes&direction=buy&gross=1000000` to quote one Test USDC. Amounts and reserves are integer base units encoded as decimal strings.
- POST `transaction` with the same order fields plus `walletAccountId`, `limit` (minimum tokens bought or maximum tokens sold), and `expiry` (Unix seconds). The authenticated trader receives a base64 unsigned legacy transaction, quote and last valid block height. The caller signs with the fee-payer wallet.

Run `python tests/client_parity.py` after building the SBF program and installing API dependencies. It checks both trade directions on both outcomes against actual token transfers in LiteSVM, using the production TypeScript decoder and builder.

## Fixture-page trade ticket

A configured, funded knockout market appears on the public match page. A trader needs a ready Turnkey Devnet wallet, Devnet SOL for network fees and account rent, and Test USDC to buy. The ticket shows the fee, total collateral and exact token limit before confirmation. A browser session stamped with the user's IndexedDB key requests Turnkey Solana transaction signing in that user's organisation. The browser verifies the signed message and broadcasts through the public Solana Devnet RPC. Only the transaction signature and last valid block height are retained in session storage, so a refreshed tab can resume confirmation without submitting a second trade.

The local browser rehearsal in scripts/fixture-ticket-rehearsal.mjs uses the installed Turnkey browser SDK, a temporary signing key and intercepted provider/RPC responses. A hosted rehearsal also requires the real Turnkey organisation configuration, signing permission, the deployed program and a funded Devnet fixture.

## Funded Devnet rehearsal

From the repository root, run `apps/api/node_modules/.bin/tsx apps/api/scripts/devnet-fixture.ts` with a funded Devnet payer at `.local/devnet/deployer.json`. The script keeps rehearsal keys and identifiers under the ignored `.local/devnet/rehearsal/` directory. Preserve that directory to resume the same fixture. It creates a six-decimal Test USDC mint, a tournament pool and a seven-day market seeded with 1,000 Test USDC. The rehearsal uses a 1% trading fee, a 50% team allocation and equal top-five prize weights. These parameters apply to this fixture only.

A separate rehearsal trader signs the purchase built by the application market client. The script verifies collateral and YES token balances after finalization. Rerunning it reads the existing position. The rehearsal uses synthetic fixture and team IDs with local payout wallets. For the public app flow, use a published knockout fixture and the payout wallets selected by its two team owners before funding that fixture.

Pass `--settlement` to run the buy, partial sale, result review, winner redemption and fee distribution on a separate synthetic fixture. Its state is stored in `.local/devnet/settlement-rehearsal/`. The reviewer finalizes the test YES result after a 30-second challenge window. The script verifies all recipient balances and the remaining vault balance. Rerunning a completed rehearsal checks the existing settlement.

## Verified results and holder claims on Devnet

Run the compiled API's `market:settle` command in a separate worker process with the API database and market settings. Supply `MARKET_CREATOR_KEY_FILE` and `MARKET_REVIEWER_KEY_FILE` to this process. Both paths refer to Devnet keypair files. The creator pays network fees. Use `--once` for a single reconciliation pass.

After trading ends the worker closes the market. A completed match with one verified winner becomes eligible after its appeal period, once open tournament disputes and pending corrections are cleared. The worker proposes the verified revision, checks it again before the reviewer finalizes it after the on-chain challenge period, and distributes the vault proceeds. On a decisive settlement, a holder can select **Claim**, review the Test USDC amount and confirm with Turnkey. The transaction burns winning tokens from the connected wallet's associated token account. A later transfer of winning tokens can create another claim.

For a cancelled match the worker checks the organiser's recorded cancellation, the absence of open tournament disputes and the absence of draft, submitted or verified match results. The reviewer rechecks these conditions after the on-chain challenge period. Void distribution releases one pending fixture and contributes zero to the tournament pool. **Claim refund** redeems both wallet positions at 0.5 Test USDC per token and returns the original payer's outstanding trading fees in the same transaction. Each side rounds down independently to a whole base unit. Wallets can claim fees after transferring their tokens, and recipients of transferred tokens can redeem their positions.


## Equal team fees

For a newly prepared fixture, the local Devnet worker freezes both teams' published match lineups before trading. Each player needs a ready embedded Devnet wallet. The match page shows the players and their equal fractions under **Team fee split**. The snapshot uses match lineup players, including a substitute if selected in that lineup. An unused substitute receives no share. Later roster, wallet or membership changes do not modify the frozen list. Existing funded fixtures retain their original payout destinations.

The team payout authority is a PDA over `["lineup", market, team UUID bytes, count as one byte, Merkle root]`. Members are ordered by player UUID. Leaves are SHA-256 of byte 0, the one-byte member index and the wallet pubkey. Parents hash byte 1 followed by the left and right digest. Duplicate the last node at an odd-width level. Fee distribution credits the winning authority's Test USDC account after the tournament contribution. Each player is entitled to the integer quotient of the net amount divided by the number of players. The first remainder-many indexes each get one additional base unit. Claim order has no effect.

**Claim team share** builds instruction 16 with count, index and a Borsh vector of sibling digests. Its accounts are the market, signing member, writable authority, authority-owned cash account, member-owned cash account, System program and SPL Token program. The authority stores a 100-bit claimed bitmap, allocated on the first claim. Claims survive reloads and leaving the team. Traders use the separate **Claim** action for winning tokens. Use `apps/api/scripts/devnet-fixture.ts --team-split` to rehearse funding, trading, reviewed settlement and three independent player claims.
