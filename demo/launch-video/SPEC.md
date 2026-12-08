# Hiosis launch film: "Every game has a crowd."

Production brief for the launch film: goal, format, look, shot list, banned treatments, QA frames and honesty rules.

GOAL:    a hackathon judge finishes knowing Hiosis gives any game, web2 or web3, an esports scene: it organises
         the tournament, streams the match, runs a prediction market on it, and pays the players from
         their performance. The web3 part is the money: markets and payouts settle on Solana. Automatic game results are a supporting feature, not the pitch.
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps.
TIME:    137 s x 30 = 4110 frames. Built on a 120 BPM grid (15 frames a beat, 60 a bar) until a
         track is chosen. Then the cuts move to the track's beats.

LOOK:    Two worlds from the product itself.
         Doubt (the old way): ground #1b0f13 (Hiosis maroon, darkened), ink #fcfbf7, accent #ed8680.
         Hiosis (the new way): ground #f0efea (app canvas), surface #fffefa, ink #292323,
         action #35171d, accent #c92b3b only on the one word that matters.
         Riftfall: drawn by the game's own renderer (apps/web/public/riftfall/render.js) via
         assets/riftfall/film.js, built from engine.js + render.js + a scripted driver (keep the game code unchanged).
         Display: Geist 800, 150-260 px, tracking -0.045em, line-height 0.9.
         Body: Geist 500, 34-44 px. Numbers, code, signatures: Geist Mono 500, tabular.
         No grain, no glow, no gradients beyond the game's sky.
OBJECTS: the real Hiosis mark (brand.tsx SVG), real screenshots from localhost:4300, and the
         market card and trade ticket rebuilt 1:1 from trade.png at 1.6x. Real values throughout:
         50.2 / 49.8, 1% fee, fill 54.8 / 45.2. Trade and payout amounts are the Devnet receipts
         (demo/riftfall/devnet-receipts.json) scaled 1000x: constant-product pricing is homogeneous, so
         spend 1,000 + fee 10 -> 1,909.09 tokens, payout 1,909.09, fee split 5 / 2.25 / 2.25 / 0.25.
         Both scenes say so on screen; no signatures are shown against scaled amounts.

MOTION:  enter expo.out 0.5-0.7 s; camera power2.inOut 0.6 s; exit power3.in 0.3 s.
         Title words blur in 8px -> 0 in 0.16 s, 0.07 s apart, no translate, then dead still.
         Cuts: hard cut on the beat (doubt), colour flood (reveal), push into a UI element
         (product), whip (into the fight), iris from the click (payout).

SHOTS:
  0.0-9.0    hook      Riftfall at fight time 10.6 s, Falcon's final strike at 14.6 s (scene 4.0 s),
                       freeze. "Every game" 4.4, "has a crowd." 5.2, hold to 9.
  9.0-30.0   doubt     Five lines, one layout each, hard cuts on bars:
                       tournaments live in group chats / bracket is a spreadsheet / every fan has a pick /
                       bets happen somewhere else / players get nothing.
  30.0-38.0  reveal    colour flood to canvas; "Give it a stage" then the mark builds piece by piece,
                       wordmark wipes in, "Esports for any game. Markets and payouts on Solana."
  38.0-48.0  host      Tournaments page establish, push into the Falcon vs Zanta card, cut to its
                       tournament page. "Run the tournament"
  48.0-57.0  watch     Match page "NOT LIVE YET" -> player wipes to live Riftfall. "Stream the fight"
  57.0-73.0  trade     Market card + ticket at 1.6x; cursor picks Falcon, Buy, types 1,
                       Review trade, "Trade confirmed", odds roll 50.2 -> 54.8.
                       "Back your side" / "Embedded wallet. No seed phrase."
  73.0-78.0  lock      ticket dims. "Trading closes at the bell"
  78.0-92.0  fight     whip into Riftfall full frame, fight time 3.0 -> 14.6 with HUD, FALCON WINS.
  92.0-102.0 report    the finish event as real JSON, typed; standings table builds.
                       "The game reports its own result"
  102.0-113.0 payout   market card flips Won / Lost; payout 1,909.09; "Players get paid" ledger, players first, lands one by one
                       with each share's basis; 1,010 -> 1,909.09 count; scaled 1000x label.
  113.0-123.0 plug     "Any game can plug in" -> real /docs/game-results capture scrolls to
                       "200 · published" -> "Web2 or web3. One API call." Brackets, Live streams,
                       Markets, Payouts.
  123.0-130.0 studio   over the idle Riftfall arena: "Built by Immortalz Gaming, a web3 game studio"
                       -> "Riftfall is our first. More games are coming."
  130.0-137.0 end      "Every game / deserves a stage" -> mark + Hiosis,
                       "Same games. Bigger possibilities." Immortalz Gaming · Built on Solana.

BANNED:  small UI floating in a dark void; glow, particles (except the game's own), purple/blue
         gradients, glass cards; three cards in a row; everything fading and sliding up; titles that
         drift after landing; the logo docked in a corner; UI tilted in 3D; invented UI states;
         any number not in the source.
QA:      4.4 (freeze + title), 15, 25 (doubt layouts), 33 (mark), 42 (push), 52 (live player),
         64 (ticket), 70 (odds 54.8), 85 (fight HUD), 96 (JSON), 106 (Won), 110 (receipts), 118 (docs), 121 (chips), 125 (studio), 135 (end).
HONESTY: the edit skips the appeal and on-chain challenge windows, so the payout scene says
         "after the challenge window". All money is Devnet Test USDC and is labelled, and the
         1000x scaling is stated on screen in the trade and payout scenes.
