# Riftfall

Play at `/riftfall/index.html` in Hiosis, or open `apps/web/public/riftfall/index.html` directly. Falcon uses A/D, W and F to move, jump and strike. Zanta uses the arrow keys and slash. Use your side’s Shift key for a short evasive dash and S or ↓ to drop through a raised platform. In solo practice Zanta is CPU-controlled. Hold strike to chain attacks, jump twice to recover, and knock your opponent out twice to win. A simultaneous final ring-out triggers a replay.

## Ember Cup recording

[Watch the narrated Ember Cup demo](./ember-cup.mp4) · [See finalized Devnet receipts](./devnet-receipts.json)

In the recording Falcon wins with one life remaining. The broadcaster shares the game tab over local LiveKit and a second browser watches the stream. The fixture host reports the final stocks directly to Hiosis, which publishes the standings. The edit skips the elapsed appeal and on-chain challenge windows.

The spectator paid 1.010000 Test USDC including the fee and redeemed 1.909090. Hiosis earned 0.005000, each of the two winning players received 0.002250, and each ranked team owner received 0.000250 from the tournament pool. The treasury separately recovered 9.090910 in unused collateral. [Purchase](https://explorer.solana.com/tx/3EpceViVvZK74x4kUeryrfPPscMcNqhthD97WRPxzZKcYQtsZE1BXHygXtusRxR7yHQ7QXYDvnPbSNEzZNwx1eQj?cluster=devnet) · [Spectator claim](https://explorer.solana.com/tx/7J4a8GqLVThnhUea6ENjwFVDg9Ef26CSeqje4NbEcStKRVbCF4BBLuNvgV1WDgGHomLp2swoUJ3mNzbcuSWtNF7?cluster=devnet) · [Fee distribution](https://explorer.solana.com/tx/56W4D7UNryH69AqntFoZ66H3WSVdc2b34JJ9fjS6rnMDDGwW967F7wEpFvFadVqEQFLSq5iThmKNeBMtaWq4h1J6?cluster=devnet) · [First player](https://explorer.solana.com/tx/3jLVcvN3o5RY62Dhbm9ciYHKkotNhXL6HSinh2s9mD8WePTwiR1y2RHaBjVCmgNdzCb1zBs2HjYeitbFuL58cPND?cluster=devnet) · [Second player](https://explorer.solana.com/tx/26LyoVJ21bszWW1iLc1NciAjNCXtvrAg5ntHKUDGnoksR5SXLkQEWzCdQ5LfbXTVFy7aKWsarQZW7zp9yA88GiuJ?cluster=devnet) · [Prize payout](https://explorer.solana.com/tx/cUvkwHdDk5kivGsZFFZDgR9txSaLWWAV1An7o2dkDS2F1FKJAoZtHtTZ5xNNsKSaZjZ5g1W6UyvcHRKcdfPBvZe?cluster=devnet)

The recording used pre-provisioned local accounts, automated player inputs, and dedicated test keys at the Turnkey signing boundary. The harness started the fixture. The game determined the result, and the transfers settled on public Solana Devnet.

## Tournament broadcast

Create a two-team knockout fixture, with Falcon in slot one and Zanta in slot two. Assign each fixture a server-side secret of at least 32 characters and a dedicated publisher user in the API's `GAME_RESULT_SOURCES` map. Configure the host with `GAME_RESULT_MATCH_ID`, `GAME_RESULT_SECRET`, `GAME_TEAM_ONE`, `GAME_TEAM_TWO`, and `HIOSIS_API_URL` including the /api/v1/ prefix.

Start the host with `node --env-file=/path/to/game.env demo/riftfall/host.mjs`. Share its tab at http://127.0.0.1:4310 in the Hiosis broadcast studio. The connected host runs two human players on one keyboard. It enables the match after Hiosis starts the fixture and closes trading.

The game host sends `POST /api/v1/matches/{id}/game-events/finish` with the X-Game-Key header and a JSON body containing eventId (UUID), teams (two UUIDs in fixture order), stocks (remaining lives, from zero to two), and outcome (first, second or draw). At least one fighter must have zero lives. The host persists pending events and retries the same ID until acknowledged. A 0–0 finish keeps the existing market closed through replay. A decisive finish publishes standings and enters Hiosis settlement. Solo practice is local and never publishes a result.
