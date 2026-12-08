export const guides = [
  {
    url: "/docs",
    title: "Overview",
    description: "Connect a game to Hiosis.",
    content:
      "Getting started, supported games, knockout format, winner or draw, eligibility, local API base.",
  },
  {
    url: "/docs/tournaments",
    title: "Host a tournament",
    description: "Set up a bracket and broadcast your first fixture.",
    content:
      "Organiser registration, participants, rules, schedule, standings, match operations, team slots, market budget, tournament API endpoints.",
  },
  {
    url: "/docs/game-results",
    title: "Send game results",
    description: "Authenticate a game server and report the final score.",
    content:
      "POST game-events/finish, fixture credential, HMAC signature, X-Game-Timestamp, X-Game-Signature, eventId, outcome, scores, detail, winner, draw, replay, refunds, retries, published, replay_required, response codes.",
  },
];
