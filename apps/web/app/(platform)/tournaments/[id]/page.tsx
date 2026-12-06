import { EventCover } from "@/components/event-cover";
import Link from "next/link";
import { notFound } from "next/navigation";
import { publicData, publicId, publicCanonical } from "@/lib/public-server";
import {
  formatLabel,
  stateLabel,
  type TournamentView,
} from "@/lib/public-types";
import {
  OriginBadge,
  Schedule,
  StandingsTable,
} from "@/components/public-competition-ui";
import { PublicTime } from "@/components/public-time";
import { Icon } from "@/components/icons";
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!publicId.test(id)) return { title: "Tournament unavailable" };
  const data = await publicData<TournamentView>(`tournaments/${id}`);
  return {
    title: data?.event.name ?? "Tournament unavailable",
    alternates: { canonical: publicCanonical(`/tournaments/${id}`) },
  };
}
export default async function Tournament({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!publicId.test(id)) notFound();
  const data = await publicData<TournamentView>(`tournaments/${id}`);
  if (!data) notFound();
  const { event, rules, participants, schedule, standings, requirements } =
    data;
  return (
    <div className="public-workspace">
      <Link className="public-back-link" href="/tournaments">
        All tournaments
      </Link>
      <EventCover id={event.id}/>
      <header className="public-event-hero">
        <div>
          <div className="public-card-top">
            <OriginBadge category={event.category} />
            {event.live && (
              <span className="live-badge">
                <span />
                Live now
              </span>
            )}
          </div>
          <p className="public-game-label">
            {event.gameName} / {stateLabel(event.state)}
          </p>
          <h1>{event.name}</h1>
          <p>By {event.organiser}</p>
          {standings?.final && <a className="section-jump" href="#standings">View final standings</a>}
        </div>
        {!["completed", "archived", "cancelled"].includes(event.state) && (
          <aside className="entry-panel" aria-label="Team applications">
            <span>Accepted teams</span>
            <strong>{event.teamCount} <small>/ {event.capacity}</small></strong>
            <Link href="/competitions" className="button">Team applications</Link>
          </aside>
        )}
      </header>
      {event.state === "cancelled" && (
        <p className="public-review-note" role="status">
          This tournament was cancelled. Published match and competition history
          remains available.
        </p>
      )}
      <dl className="event-facts">
        <div>
          <dt>Format</dt>
          <dd>{formatLabel(rules.format)}</dd>
        </div>
        <div>
          <dt>Teams</dt>
          <dd>
            {event.teamCount} / {event.capacity}
          </dd>
        </div>
        <div>
          <dt>Lineup</dt>
          <dd>
            {rules.lineupSize} {rules.lineupSize === 1 ? "player" : "players"}
          </dd>
        </div>
        <div>
          <dt>Starts</dt>
          <dd>
            <PublicTime value={event.startsAt} />
          </dd>
        </div>
      </dl>
      {event.seasonId && (
        <Link className="public-back-link" href={`/seasons/${event.seasonId}`}>
          Official season table
        </Link>
      )}
      <nav className="public-anchor-nav" aria-label="Tournament sections">
        <a href="#schedule">Schedule</a>
        <a href="#teams">Teams</a>
        <a href="#standings">Standings</a>
        <a href="#rules">Rules</a>
      </nav>
      <section id="schedule">
        <div className="public-section-heading">
          <h2>Match schedule</h2>
          <span>Times include your timezone</span>
        </div>
        <Schedule {...schedule} />
      </section>
      <section id="teams" className="public-detail-section">
        <div className="public-section-heading">
          <h2>The contenders</h2>
          <span>{participants.length} accepted teams</span>
        </div>
        {!participants.length ? (
          <p className="public-empty-copy">
            Accepted teams will appear here after organiser approval.
          </p>
        ) : (
          <ul className="public-team-grid">
            {participants.map((team) => (
              <li key={team.entryId}>
                <Link href={`/teams/${team.teamId}`}>
                  <span className="team-monogram" aria-hidden="true">
                    {team.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span>
                    {team.name}
                    <small>{stateLabel(team.progression)}</small>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section id="standings" className="public-detail-section">
        <div className="public-section-heading">
          <h2>{standings?.final ? "Final standings" : "Standings"}</h2>
          <Icon name="tournament" />
        </div>
        <StandingsTable standings={standings} />
      </section>
      <section id="rules" className="public-detail-section">
        <div className="public-section-heading">
          <h2>The rulebook</h2>
          <span>Published version {rules.revision}</span>
        </div>
        <dl className="public-rule-grid">
          <div>
            <dt>Roster</dt>
            <dd>
              {rules.rosterMin} to {rules.rosterMax} players /{" "}
              {rules.lineupSize} in play
            </dd>
          </div>
          <div>
            <dt>Applications open</dt>
            <dd>
              <PublicTime value={event.registrationOpensAt} />
            </dd>
          </div>
          <div>
            <dt>Applications close</dt>
            <dd>
              <PublicTime value={event.registrationClosesAt} />
            </dd>
          </div>
          <div>
            <dt>Participant lock</dt>
            <dd>
              <PublicTime value={event.participantLockAt} />
            </dd>
          </div>
          <div>
            <dt>Draw</dt>
            <dd>{String(rules.rules.drawMethod ?? "Published seeding")}</dd>
          </div>
          <div>
            <dt>Tie-breaks</dt>
            <dd>
              {rules.rules.tieBreaker === "audited_match"
                ? "Staff-audited tie-break match"
                : String(
                    rules.rules.tieBreaker ?? "Published tournament policy",
                  )}
            </dd>
          </div>
          <div>
            <dt>No-show grace</dt>
            <dd>{String(rules.rules.noShowMinutes ?? 10)} minutes</dd>
          </div>
          <div>
            <dt>Result appeals</dt>
            <dd>
              {String(rules.rules.appealMinutes ?? 30)} minutes after
              verification
            </dd>
          </div>
          <div>
            <dt>Matches per stage</dt>
            <dd>{String(rules.rules.matchesPerStage ?? 1)}</dd>
          </div>
          <div>
            <dt>Uneven fields</dt>
            <dd>
              {rules.rules.byes === true
                ? "Byes are permitted"
                : "No automatic byes"}
            </dd>
          </div>
          <div>
            <dt>Waiting list</dt>
            <dd>
              {rules.rules.waitingList === true
                ? `Available / ${String(rules.rules.offerHours ?? 24)} hours to accept an offered place`
                : "No waiting list"}
            </dd>
          </div>
          <div>
            <dt>Emergency substitutions</dt>
            <dd>
              {rules.rules.allowEmergencySubstitutions === true
                ? `Reviewed exceptions / up to ${String(rules.rules.maxEmergencySubstitutions ?? 0)}`
                : "No emergency substitution exception"}
            </dd>
          </div>
          {rules.format === "placement_heats" && (
            <>
              <div>
                <dt>Heat size / advancement</dt>
                <dd>
                  {String(rules.rules.teamsPerHeat)} teams / top{" "}
                  {String(rules.rules.advance)} advance
                </dd>
              </div>
              <div>
                <dt>Placement points</dt>
                <dd>
                  {Array.isArray(rules.rules.placementPoints)
                    ? rules.rules.placementPoints.join(" / ")
                    : "Published scoring policy"}
                </dd>
              </div>
            </>
          )}
        </dl>
        <details className="public-rule-disclosure">
          <summary>Eligibility and competition policy</summary>
          <ul>
            <li>
              Minimum account age: {String(requirements.minAccountAgeDays ?? 0)}{" "}
              days
            </li>
            <li>
              Verified matches required:{" "}
              {String(requirements.minVerifiedMatches ?? 0)}
            </li>
            <li>
              Activity points required:{" "}
              {String(requirements.minActivityPoints ?? 0)}
            </li>
            {requirements.profileComplete === true && (
              <li>A completed player profile is required.</li>
            )}
            {requirements.confirmedHandle === true && (
              <li>An organiser-confirmed game handle is required.</li>
            )}
            <li>
              {rules.rules.independentVerification === true
                ? "Independent staff verification is required for results."
                : "Authorised staff verify match results."}
            </li>
            {rules.rules.broadcastRequired === true && (
              <li>An approved spectator broadcast is required for play.</li>
            )}
            <li>
              Active teammates required:{" "}
              {String(requirements.minActiveMembers ?? 0)} within{" "}
              {String(requirements.activeWithinDays ?? 60)} days.
            </li>
            <li>
              Admission requires organiser approval and available capacity.
            </li>
            {requirements.qualifierMode !== "none" &&
              requirements.qualifierMode !== undefined && (
                <li>
                  Qualifying events ({String(requirements.qualifierMode)}{" "}
                  required):{" "}
                  {Array.isArray(requirements.qualifiers) &&
                  requirements.qualifiers.length
                    ? requirements.qualifiers.map(
                        (q: { id: string; name: string }) => (
                          <Link
                            className="public-qualifier-link"
                            key={q.id}
                            href={`/tournaments/${q.id}`}
                          >
                            {q.name}
                          </Link>
                        ),
                      )
                    : "Check team readiness for the current qualifying-event requirements."}
                </li>
              )}
            <li>
              {String(
                rules.rules.disqualificationRule ??
                  "Staff-confirmed tournament rule violations are reviewed by organisers.",
              )}
            </li>
          </ul>
          <Link href="/readiness">
            Check your team readiness
          </Link>
        </details>
        <details className="public-rule-disclosure">
          <summary>About this tournament</summary>
          <p>{event.description}</p>
        </details>
      </section>
    </div>
  );
}
