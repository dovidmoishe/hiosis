import { EventCover } from "@/components/event-cover";
import Link from "next/link";
import { notFound } from "next/navigation";
import { publicData, publicId, publicCanonical } from "@/lib/public-server";
import {
  categoryLabel,
  formatLabel,
  stateLabel,
  scoreLabel,
  type TournamentView,
} from "@/lib/public-types";
import { Schedule, StandingsTable } from "@/components/public-competition-ui";
import { PublicTime } from "@/components/public-time";
import { DisclosureIcon, Icon } from "@/components/icons";
import { TournamentSections } from "./tournament-sections";
import styles from "./tournament.module.css";

function minutes(value: unknown) {
  return `${String(value)} ${Number(value) === 1 ? "minute" : "minutes"}`;
}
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
  const onlyMatch = schedule.items.length === 1 ? schedule.items[0] : null;
  return (
    <div className="public-workspace">
      <Link className="public-back-link" href="/tournaments">
        All tournaments
      </Link>
      <header className={styles.hero}>
        <EventCover id={event.id} />
        <div className={styles.identity}>
          <p className={styles.kicker}>
            {event.gameName} <span>·</span> {stateLabel(event.state)}
            {event.live && <strong>Live now</strong>}
          </p>
          <h1>{event.name}</h1>
          <p className={styles.byline}>
            {categoryLabel(event.category)} <span>·</span> By {event.organiser}
          </p>
          {standings?.final && onlyMatch?.hasResult ? (
            <Link
              className={styles.heroAction}
              href={`/matches/${onlyMatch.id}`}
            >
              View match result <Icon name="arrow" size={15} />
            </Link>
          ) : !["completed", "archived", "cancelled"].includes(event.state) ? (
            <Link className={styles.heroAction} href="/competitions">
              Team applications <Icon name="arrow" size={15} />
            </Link>
          ) : null}
        </div>
      </header>
      {event.state === "cancelled" && (
        <p className="public-review-note" role="status">
          This tournament was cancelled. Published match and competition history
          remains available.
        </p>
      )}
      {event.seasonId && (
        <Link className="public-back-link" href={`/seasons/${event.seasonId}`}>
          Official season table
        </Link>
      )}
      <TournamentSections
        initial={standings?.final ? "standings" : "schedule"}
        panels={{
          schedule: (
            <section aria-label="Matches">
              <div className="public-section-heading">
                <h2>Match schedule</h2>
              </div>
              <Schedule {...schedule} />
            </section>
          ),
          teams: (
            <section aria-label="Teams">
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
          ),
          standings: (
            <section aria-label="Standings">
              <div className="public-section-heading">
                <h2>{standings?.final ? "Final standings" : "Standings"}</h2>
              </div>
              {standings?.final &&
              !standings.underReview &&
              standings.rows.length ? (
                <>
                  <ol className={styles.placements}>
                    {standings.rows.map((row) => (
                      <li key={row.teamId} data-first={row.position === 1}>
                        <span
                          className={styles.place}
                          aria-label={`Place ${row.position}`}
                        >
                          {row.position}
                        </span>
                        <Link href={`/teams/${row.teamId}`}>{row.name}</Link>
                        {row.points !== null && (
                          <span className={styles.points}>
                            {scoreLabel(row.points)}{" "}
                            {Number(row.points) === 1 ? "pt" : "pts"}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                  <details className={styles.breakdown}>
                    <summary>
                      Full standings <DisclosureIcon />
                    </summary>
                    <StandingsTable standings={standings} />
                  </details>
                </>
              ) : (
                <StandingsTable standings={standings} />
              )}
            </section>
          ),
          rules: (
            <div>
              <dl className={styles.facts}>
                <div>
                  <dt>Format</dt>
                  <dd>{formatLabel(rules.format)}</dd>
                </div>
                <div>
                  <dt>Teams accepted</dt>
                  <dd>
                    {event.teamCount} / {event.capacity}
                  </dd>
                </div>
                <div>
                  <dt>Lineup</dt>
                  <dd>
                    {rules.lineupSize}{" "}
                    {rules.lineupSize === 1 ? "player" : "players"}
                  </dd>
                </div>
                <div>
                  <dt>Starts</dt>
                  <dd>
                    <PublicTime value={event.startsAt} />
                  </dd>
                </div>
              </dl>
              <section className={styles.rulebook}>
                <header>
                  <h2>The rulebook</h2>
                  <p>Published version {rules.revision}</p>
                </header>
                <div className={styles.chapters}>
                  <details open={event.state !== "registration_open"}>
                    <summary>
                      Teams and lineups
                      <DisclosureIcon />
                    </summary>
                    <dl className={styles.rows}>
                      <div>
                        <dt>Roster</dt>
                        <dd>
                          {rules.rosterMin === rules.rosterMax
                            ? rules.rosterMax
                            : `${rules.rosterMin}–${rules.rosterMax}`}{" "}
                          {rules.rosterMax === 1 ? "player" : "players"} ·{" "}
                          {rules.lineupSize} in play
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
                    </dl>
                  </details>
                  <details open={event.state === "registration_open"}>
                    <summary>
                      Registration dates
                      <DisclosureIcon />
                    </summary>
                    <dl className={styles.rows}>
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
                    </dl>
                  </details>
                  <details>
                    <summary>
                      Match rules
                      <DisclosureIcon />
                    </summary>
                    <dl className={styles.rows}>
                      <div>
                        <dt>Draw</dt>
                        <dd>
                          {String(
                            rules.rules.drawMethod ?? "Published seeding",
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Tie-breaks</dt>
                        <dd>
                          {rules.rules.tieBreaker === "audited_match"
                            ? "Staff-audited tie-break match"
                            : String(
                                rules.rules.tieBreaker ??
                                  "Published tournament policy",
                              )}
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
                        <dt>No-show grace</dt>
                        <dd>{minutes(rules.rules.noShowMinutes ?? 10)}</dd>
                      </div>
                      <div>
                        <dt>Result appeals</dt>
                        <dd>
                          {minutes(rules.rules.appealMinutes ?? 30)} after
                          verification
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
                  </details>
                  <details>
                    <summary>
                      Eligibility and competition policy <DisclosureIcon />
                    </summary>
                    <ul>
                      <li>
                        Minimum account age:{" "}
                        {String(requirements.minAccountAgeDays ?? 0)} days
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
                        <li>
                          An approved spectator broadcast is required for play.
                        </li>
                      )}
                      <li>
                        Active teammates required:{" "}
                        {String(requirements.minActiveMembers ?? 0)} within{" "}
                        {String(requirements.activeWithinDays ?? 60)} days.
                      </li>
                      <li>
                        Admission requires organiser approval and available
                        capacity.
                      </li>
                      {requirements.qualifierMode !== "none" &&
                        requirements.qualifierMode !== undefined && (
                          <li>
                            Qualifying events (
                            {String(requirements.qualifierMode)} required):{" "}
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
                    <Link href="/readiness">Check your team readiness</Link>
                  </details>
                  <details>
                    <summary>
                      About this tournament <DisclosureIcon />
                    </summary>
                    <p>{event.description}</p>
                  </details>
                </div>
              </section>
            </div>
          ),
        }}
      />
    </div>
  );
}
