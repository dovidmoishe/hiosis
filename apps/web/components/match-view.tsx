"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  type MatchView,
  categoryLabel,
  scoreLabel,
  slotLabel,
  stateLabel,
} from "@/lib/public-types";
import { FixtureMarket } from "./fixture-market";
import { BroadcastPlayer } from "./broadcast-player";
import { PublicTime } from "./public-time";
import { ShareMatch } from "./share-match";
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
    <div className="public-workspace watch-room">
      <div className="watch-mast">
        <Link href={`/tournaments/${event.id}`}>← {event.name}</Link>
        <ShareMatch matchId={match.id} />
      </div>
      <BroadcastPlayer
        matchId={match.id}
        initialStatus={data.stream}
        matchState={match.state}
      />
      <header className="watch-scoreboard">
        <p>
          {event.gameName} · {match.stageName} · Match {match.ordinal}
        </p>
        <h1>
          {slots.map((slot, index) => {
            const score =
              !refreshError &&
              result?.scores.find((entry) => entry.teamId === slot.teamId);
            return (
              <span key={slot.position} className="watch-competitor">
                {index > 0 && <small>vs</small>}
                {slot.teamId ? (
                  <Link href={`/teams/${slot.teamId}`}>{slotLabel(slot)}</Link>
                ) : (
                  slotLabel(slot)
                )}
                {score && score.score !== null && (
                  <b aria-label={`Score ${scoreLabel(score.score)}`}>
                    {scoreLabel(score.score)}
                  </b>
                )}
              </span>
            );
          })}
        </h1>
        <div className="watch-status">
          <span>{stateLabel(match.state)}</span>
          {["scheduled", "awaiting_attendance"].includes(match.state) && (
            <PublicTime value={match.scheduledAt} />
          )}
          <Link href={`/tournaments/${event.id}#standings`}>
            Tournament standings
          </Link>
        </div>
      </header>
      {refreshError ? (
        <p role="status" className="public-review-note">
          Results are temporarily unavailable while we reconnect.
        </p>
      ) : result?.underReview ? (
        <p role="status" className="public-review-note">
          Result under review. The last verified scores are shown.
        </p>
      ) : !result &&
        ["awaiting_results", "under_review", "disputed", "completed"].includes(
          match.state,
        ) ? (
        <p role="status">Final result pending.</p>
      ) : null}
      {match.format === "single_elimination" && (
        <FixtureMarket
          key={match.id}
          id={match.id}
          slots={slots}
          preMatch={["scheduled", "awaiting_attendance"].includes(match.state)}
        />
      )}
      {result && !refreshError && (
        <details className="watch-disclosure" id="results">
          <summary>Score breakdown</summary>
          <div className="watch-disclosure-body">
            <span>Verified revision {result.revision}</span>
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
          </div>
        </details>
      )}
      <details className="watch-disclosure">
        <summary>Match details</summary>
        <div className="watch-disclosure-body">
          <dl>
            <div>
              <dt>Organiser</dt>
              <dd>
                {event.organiser} · {categoryLabel(event.category)}
              </dd>
            </div>
            <div>
              <dt>Scheduled</dt>
              <dd>
                <PublicTime value={match.scheduledAt} />
              </dd>
            </div>
            <div>
              <dt>Lineup</dt>
              <dd>
                {data.rules.lineupSize}{" "}
                {data.rules.lineupSize === 1 ? "player" : "players"} per team
              </dd>
            </div>
            <div>
              <dt>Match ID</dt>
              <dd>{match.id}</dd>
            </div>
          </dl>
          {["completed", "cancelled"].includes(match.state) && !data.replay && (
            <p>No replay retained for this match.</p>
          )}
        </div>
      </details>
    </div>
  );
}
