"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  type MatchView,
  categoryLabel,
  formatLabel,
  scoreLabel,
  slotLabel,
  stateLabel,
} from "@/lib/public-types";
import { FixtureMarket } from "./fixture-market";
import { BroadcastPlayer } from "./broadcast-player";
import { PublicTime } from "./public-time";
import { ShareMatch } from "./share-match";
import { Icon } from "./icons";
export function MatchViewContent({ initial }: { initial: MatchView }) {
  const [data, setData] = useState(initial),
    [unavailable, setUnavailable] = useState(false),
    [refreshError, setRefreshError] = useState(false);
  useEffect(() => {
    let active = true,
      pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const r = await fetch(`/api/public/matches/${initial.match.id}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        });
        if (!active) return;
        if (r.status === 404) {
          setUnavailable(true);
          return;
        }
        if (!r.ok) throw new Error("Refresh unavailable");
        const d = (await r.json()) as MatchView;
        if (active) {
          setData(d);
          setUnavailable(false);
          setRefreshError(false);
        }
      } catch {
        if (active) setRefreshError(true);
      } finally {
        pending = false;
      }
    }
    const timer = setInterval(() => void refresh(), 15000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [initial.match.id]);
  if (unavailable)
    return (
      <div className="public-workspace public-empty" role="status">
        <h1>Match unavailable.</h1>
        <p>This competition is not currently public.</p>
        <Link href="/tournaments">Browse tournaments</Link>
      </div>
    );
  const { event, match, result, slots } = data;
  return (
    <div className="public-workspace">
      <Link className="public-back-link" href={`/tournaments/${event.id}`}>
        {event.name}
        <Icon name="arrow" />
      </Link>
      <header className="public-match-heading">
        <div>
          <p className="public-game-label">
            {event.gameName} / {categoryLabel(event.category)}
          </p>
          <h1>
            Match {match.ordinal}
            <span className="public-state">{stateLabel(match.state)}</span>
          </h1>
          <p>
            {match.stageName} / {formatLabel(match.format)}
          </p>
        </div>
        <ShareMatch matchId={match.id} />
      </header>
      <div className="match-lineup-banner">
        {slots.map((slot) => (
          <div key={slot.position}>
            <span className="team-monogram" aria-hidden="true">
              {slot.name?.slice(0, 2).toUpperCase() ?? "--"}
            </span>
            {slot.teamId ? (
              <Link href={`/teams/${slot.teamId}`}>{slotLabel(slot)}</Link>
            ) : (
              <span>{slotLabel(slot)}</span>
            )}
          </div>
        ))}
      </div>
      <div className="public-watch-grid">
        <div>
          <BroadcastPlayer
            matchId={match.id}
            initialStatus={data.stream}
          {match.format === "single_elimination" && <FixtureMarket key={match.id} id={match.id} slots={slots} preMatch={["scheduled","awaiting_attendance"].includes(match.state)} />}
            matchState={match.state}
          />
          <section id="results" className="public-detail-section">
            <div className="public-section-heading">
              <h2>Match result</h2>
              {result && !refreshError && (
                <span>Verified revision {result.revision}</span>
              )}
            </div>
            {refreshError ? (
              <p role="status" className="public-review-note">
                Results are temporarily unavailable while we reconnect. This
                page will refresh automatically.
              </p>
            ) : result ? (
              <>
                {result.underReview && (
                  <p role="status" className="public-review-note">
                    This result is under review. The last verified scores are
                    shown; progression may change after a ruling.
                  </p>
                )}
                <div
                  className="public-table-scroll"
                  role="region"
                  aria-label="Verified match result"
                  tabIndex={0}
                >
                  <table className="public-table">
                    <caption className="sr-only">
                      Verified match result, revision {result.revision}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Team</th>
                        <th scope="col">Place</th>
                        <th scope="col">Score</th>
                        <th scope="col">Points</th>
                        <th scope="col">Outcome</th>
                        <th scope="col">Progress</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.scores.map((score) => (
                        <tr key={score.teamId}>
                          <th scope="row">
                            <Link href={`/teams/${score.teamId}`}>
                              {score.name}
                            </Link>
                          </th>
                          <td>{score.placement ?? "--"}</td>
                          <td>{scoreLabel(score.score)}</td>
                          <td>{scoreLabel(score.points)}</td>
                          <td>{stateLabel(score.outcome)}</td>
                          <td>{stateLabel(score.progression ?? "pending")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="public-organiser">
                  Verified <PublicTime value={result.verifiedAt} />
                </p>
              </>
            ) : (
              <p className="public-empty-copy">
                {match.state === "cancelled"
                  ? "This match was cancelled. No verified result has been published."
                  : [
                        "awaiting_results",
                        "under_review",
                        "disputed",
                        "completed",
                      ].includes(match.state)
                    ? "Results are awaiting staff verification. Draft scores are not public."
                    : "Verified results will appear here after the match is audited."}
              </p>
            )}
            {["completed", "cancelled"].includes(match.state) &&
              !data.replay && (
                <p className="public-organiser">
                  No replay retained for this match.
                </p>
              )}
          </section>
        </div>
        <aside className="public-match-context" aria-label="Match context">
          <span className="eyebrow">MATCH BRIEF</span>
          <h2>{event.name}</h2>
          <dl>
            <div>
              <dt>Organiser</dt>
              <dd>{event.organiser}</dd>
            </div>
            <div>
              <dt>Category</dt>
              <dd>{categoryLabel(event.category)}</dd>
            </div>
            <div>
              <dt>Scheduled</dt>
              <dd>
                <PublicTime value={match.scheduledAt} />
              </dd>
            </div>
            <div>
              <dt>Stage</dt>
              <dd>{match.stageName}</dd>
            </div>
            <div>
              <dt>Lineup</dt>
              <dd>
                {data.rules.lineupSize}{" "}
                {data.rules.lineupSize === 1 ? "player" : "players"} per team
              </dd>
            </div>
          </dl>
          <Link
            className="button secondary"
            href={`/tournaments/${event.id}#standings`}
          >
            Tournament standings
            <Icon name="arrow" />
          </Link>
          <p className="public-organiser">
            Stream status is separate from match play and official results.
          </p>
          <p className="public-match-reference">Match reference {match.id}</p>
        </aside>
      </div>
    </div>
  );
}
