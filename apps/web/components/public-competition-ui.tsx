import { EventCover } from "./event-cover";
import Link from "next/link";
import { Icon } from "./icons";
import { PublicTime } from "./public-time";
import {
  categoryLabel,
  formatLabel,
  scoreLabel,
  slotLabel,
  stateLabel,
  type PublicEvent,
  type PublicMatch,
  type PublicSlot,
  type Standings,
} from "@/lib/public-types";
export function OriginBadge({ category }: { category: string }) {
  return (
    <span className={`origin-badge ${category}`}>
      {categoryLabel(category)}
    </span>
  );
}
export function EventCard({ event }: { event: PublicEvent }) {
  return (
    <article className="public-event-card">
      <div className="event-card-media">
        <EventCover id={event.id}/>
        <div className="public-card-top">
          <OriginBadge category={event.category}/>
          {event.live && <span className="live-badge"><span/>Live</span>}
        </div>
      </div>
      <div className="event-card-body">
        <p className="public-game-label">{event.gameName}</p>
        <h2><Link href={`/tournaments/${event.id}`}>{event.name}</Link></h2>
        <p className="public-organiser">By {event.organiser}</p>
        <div className="public-card-meta">
          <span><Icon name="team" size={15}/>{event.teamCount} / {event.capacity} teams</span>
          <span>{stateLabel(event.state)}</span>
        </div>
        <div className="event-card-foot"><p className="public-card-time"><PublicTime value={event.startsAt}/></p>
          <Link className="card-open" href={`/tournaments/${event.id}`} aria-label="View tournament"><Icon name="arrow" size={18}/></Link>
        </div>
      </div>
    </article>
  );
}
export function MatchCard({
  match,
  slots,
}: {
  match: PublicMatch;
  slots: PublicSlot[];
}) {
  return (
    <article
      className={`public-match-card ${match.state === "cancelled" ? "is-cancelled" : ""}`}
    >
      <div className="public-card-top">
        <span className="public-game-label">Match {match.ordinal}</span>
        {match.live ? (
          <span className="live-badge">
            <span />
            Live
          </span>
        ) : (
          <span className="public-state">{stateLabel(match.state)}</span>
        )}
      </div>
      <h3>{match.stageName}</h3>
      <ol className="match-team-list">
        {slots.map((slot) => (
          <li key={slot.position}>
            <span className="team-monogram" aria-hidden="true">
              {slot.name?.slice(0, 2).toUpperCase() ?? (slot.bye ? "--" : "?")}
            </span>
            <span>{slotLabel(slot)}</span>
          </li>
        ))}
      </ol>
      <p className="public-card-time">
        <PublicTime value={match.scheduledAt} />
      </p>
      <Link className="public-card-action" href={`/matches/${match.id}`}>
        {match.live
          ? "Watch live"
          : match.hasResult
            ? "View result"
            : "Match details"}
      </Link>
    </article>
  );
}
export function Schedule({
  items,
  slots,
}: {
  items: PublicMatch[];
  slots: PublicSlot[];
}) {
  if (!items.length)
    return (
      <div className="public-empty">
        <h3>Draw not published yet.</h3>
        <p>
          Accepted teams and match times will appear here after publication.
        </p>
      </div>
    );
  const stages = Array.from(new Set(items.map((m) => m.stageId)));
  return (
    <div className="public-stages">
      {stages.map((id) => (
        <section
          key={id}
          aria-label={items.find((m) => m.stageId === id)!.stageName}
        >
          <div className="public-section-heading">
            <h3>{items.find((m) => m.stageId === id)!.stageName}</h3>
            <span>
              {formatLabel(items.find((m) => m.stageId === id)!.format)}
            </span>
          </div>
          <div className="public-match-grid">
            {items
              .filter((m) => m.stageId === id)
              .map((match) => (
                <MatchCard
                  key={match.id}
                  match={match}
                  slots={slots.filter((s) => s.matchId === match.id)}
                />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
export function StandingsTable({ standings }: { standings: Standings | null }) {
  if (!standings)
    return (
      <p className="public-empty-copy">
        Standings will appear after verified results are published.
      </p>
    );
  return (
    <>
      {standings.underReview && (
        <p className="public-review-note" role="status">
          These published standings are under review. Qualification may change
          after a ruling.
        </p>
      )}
      <p className="public-organiser">
        {standings.final ? "Final standings" : "Published standings"} / revision{" "}
        {standings.revision}
      </p>
      <div
        className="public-table-scroll"
        role="region"
        aria-label="Published tournament standings"
        tabIndex={0}
      >
        <table className="public-table">
          <caption className="sr-only">
            {standings.final ? "Final" : "Current"} published tournament
            standings
          </caption>
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Team</th>
              <th scope="col">Played</th>
              <th scope="col">W / L</th>
              <th scope="col">Points</th>
              <th scope="col">Progress</th>
            </tr>
          </thead>
          <tbody>
            {standings.rows.map((r) => (
              <tr key={r.teamId}>
                <td>{r.position}</td>
                <th scope="row">
                  <Link href={`/teams/${r.teamId}`}>{r.name}</Link>
                </th>
                <td>{r.played}</td>
                <td>
                  {r.wins ?? "--"} / {r.losses ?? "--"}
                </td>
                <td>{scoreLabel(r.points)}</td>
                <td>{stateLabel(r.progression)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
