export type PublicEvent = {
  id: string;
  name: string;
  description: string;
  category: string;
  state: string;
  gameId: string;
  gameName: string;
  organiser: string;
  startsAt: string;
  endsAt: string | null;
  registrationOpensAt: string;
  registrationClosesAt: string;
  participantLockAt: string;
  capacity: number;
  seasonId: string | null;
  teamCount: number;
  live: boolean;
};
export type PublicSlot = {
  matchId: string;
  position: number;
  teamId: string | null;
  name: string | null;
  sourceMatchId: string | null;
  sourceOrdinal: number | null;
  sourcePlacement: number | null;
  bye: boolean;
};
export type PublicMatch = {
  id: string;
  ordinal: number;
  state: string;
  version: number;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  stageId: string;
  stageName: string;
  stageOrdinal: number;
  format: string;
  live: boolean;
  hasResult: boolean;
};
export type Standings = {
  revision: number;
  final: boolean;
  publishedAt: string;
  underReview: boolean;
  rows: {
    teamId: string;
    name: string;
    position: number;
    played: number;
    wins: number | null;
    losses: number | null;
    points: string | null;
    progression: string;
  }[];
};
export type Discovery = {
  items: PublicEvent[];
  hasMore: boolean;
  offset: number;
  games: { id: string; name: string }[];
};
export type TournamentView = {
  event: PublicEvent;
  rules: {
    id: string;
    revision: number;
    format: string;
    rosterMin: number;
    rosterMax: number;
    lineupSize: number;
    rules: Record<string, unknown>;
  };
  requirements: Record<string, unknown>;
  participants: {
    entryId: string;
    teamId: string;
    name: string;
    progression: string;
  }[];
  schedule: { items: PublicMatch[]; slots: PublicSlot[] };
  standings: Standings | null;
};
export type StreamStatus = {
  sessionId: string | null;
  state: string;
  configured?: boolean;
};
export type MatchView = {
  event: PublicEvent;
  match: PublicMatch;
  slots: PublicSlot[];
  rules: { format: string; lineupSize: number };
  result: {
    revision: number;
    verifiedAt: string;
    underReview: boolean;
    scores: {
      teamId: string;
      name: string;
      placement: number | null;
      score: string | null;
      points: string | null;
      outcome: string;
      progression: string | null;
    }[];
  } | null;
  standings: Standings | null;
  stream: StreamStatus;
  replay: null;
};
export const categoryLabel = (category: string) =>
  ({
    official: "Official Immortalz",
    community: "Community-organised",
    publisher: "Game-organised",
  })[category] ?? "Tournament";
export const formatLabel = (format: string) =>
  format === "single_elimination"
    ? "Single elimination"
    : format === "placement_heats"
      ? "Placement heats"
      : format.replaceAll("_", " ");
export const stateLabel = (state: string) => state.replaceAll("_", " ");
export const scoreLabel = (value: string | null) =>
  value === null ? "--" : value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
export function slotLabel(slot: PublicSlot) {
  return (
    slot.name ??
    (slot.bye
      ? "Bye"
      : slot.sourceMatchId
        ? `${slot.sourcePlacement === 1 ? "Winner" : `Placement ${slot.sourcePlacement}`} from match ${slot.sourceOrdinal ?? "pending"}`
        : "Participant pending")
  );
}
