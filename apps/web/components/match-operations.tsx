"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { DisclosureIcon } from "./icons";
import { VerifyStaff } from "./admin-controls";
type Match = {
  id: string;
  ordinal: number;
  state: string;
  version: number;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
};
type Schedule = {
  items: Match[];
  slots: {
    matchId: string;
    position: number;
    name: string | null;
    sourceMatchId: string | null;
    sourcePlacement: number | null;
    bye: boolean;
  }[];
};
type Draw = {
  id: string;
  revision: number;
  method: string;
  publishedAt: string | null;
  supersededAt: string | null;
  inputs: {
    replacement?: {
      sourceDrawId: string;
      matches: { id: string; ordinal: number; scheduledAt: string | null }[];
    };
    plan: {
      ordinal: number;
      round: number;
      slots: {
        entryId?: string;
        source?: number;
        placement?: number;
        bye?: boolean;
      }[];
    }[];
  };
};
type Detail = {
  match: Match;
  canManage: boolean;
  room: string | null;
  notes: string | null;
  participants: { id: string; position: number; attendance: string }[];
  lineups: { participantId: string; userId: string; name: string }[];
  staff: { userId: string; role: string }[];
};
export function MatchOperations() {
  const [events, setEvents] = useState<{ id: string; name: string }[]>([]),
    [eventId, setEvent] = useState(""),
    [schedule, setSchedule] = useState<Schedule | null>(null),
    [draws, setDraws] = useState<Draw[]>([]),
    [entries, setEntries] = useState<{ id: string; name: string }[]>([]),
    [order, setOrder] = useState<string[]>([]),
    [selectedMatch, setSelectedMatch] = useState(""),
    [detail, setDetail] = useState<Detail | null>(null),
    [mine, setMine] = useState<
      {
        id: string;
        ordinal: number;
        state: string;
        scheduledAt: string | null;
        tournamentId: string;
        tournamentName: string;
      }[]
    >([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ items: typeof events }>("competitions", "list")
      .then((d) => setEvents(d.items))
      .catch((e) => setError(message(e)));
    api<{ items: typeof mine }>("operations", "mine")
      .then((d) => setMine(d.items))
      .catch(() => {});
    const clear = () => {
      setSelectedMatch("");
      setDetail(null);
      setDraws([]);
      setEntries([]);
      setOrder([]);
      setMine([]);
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => window.removeEventListener("hiosis:session-expired", clear);
  }, []);
  async function load(id: string) {
    setSelectedMatch("");
    setEvent(id);
    setDetail(null);
    setSchedule(null);
    setDraws([]);
    setEntries([]);
    setError("");
    try {
      setSchedule(await api<Schedule>("operations", `public/${id}`));
    } catch (e) {
      setError(message(e));
    }
    try {
      const d = await api<{ items: Draw[]; entries: typeof entries }>(
        "operations",
        `draws/${id}`,
      );
      setDraws(d.items);
      setEntries(d.entries);
      setOrder(d.entries.map((e) => e.id));
    } catch {
      /* Public schedule remains available. */
    }
  }
  async function match(id: string) {
    setSelectedMatch(id);
    setDetail(null);
    try {
      setDetail(await api<Detail>("operations", `match/${id}`));
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }
  async function act(path: string, body: unknown) {
    setBusy(true);
    try {
      const d = await api<{ blocked?: boolean }>("operations", path, body);
      setNotice(
        d.blocked ? "Readiness requires review." : "Operation recorded.",
      );
      setError("");
      if (eventId)
        setSchedule(await api<Schedule>("operations", `public/${eventId}`));
      if (path === "draft" || path === "rebalance" || path === "publish") {
        const d = await api<{ items: Draw[]; entries: typeof entries }>(
          "operations",
          `draws/${eventId}`,
        );
        setDraws(d.items);
        setEntries(d.entries);
      }
      if (detail) await match(detail.match.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const reason = (
    <label>
      Reason
      <input name="reason" required minLength={8} maxLength={500} />
    </label>
  );
  const current = draws[0];
  return (
    <div className="catalogue-workspace operations-workspace" aria-busy={busy}>
      {error && (
        <div role="alert" className="auth-error">
          {error}
          <VerifyStaff
            onVerified={() => {
              if (selectedMatch) void match(selectedMatch);
              else if (eventId) void load(eventId);
            }}
          />
        </div>
      )}
      {notice && (
        <p role="status" className="workspace-notice">
          {notice}
        </p>
      )}
      <section>
        <h2>Your match queue.</h2>
        {!mine.length && <p>No assigned matches yet.</p>}
        {mine.map((m) => (
          <button
            key={m.id}
            className="catalogue-card catalogue-select"
            onClick={() => {
              void load(m.tournamentId).then(() => match(m.id));
            }}
          >
            <strong>
              {m.tournamentName} / Match {m.ordinal}
            </strong>
            <span>
              {m.scheduledAt
                ? new Date(m.scheduledAt).toLocaleString()
                : "Time to be assigned"}{" "}
              / {m.state.replaceAll("_", " ")}
            </span>
          </button>
        ))}
      </section>
      <label className="auth-fields">
        Tournament
        <select
          aria-label="Operations tournament"
          value={eventId}
          onChange={(e) => void load(e.target.value)}
        >
          <option value="">Choose a tournament</option>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      {entries.length > 0 && (
        <details className="team-create">
          <summary>
            Draw studio
            <DisclosureIcon />
          </summary>
          <p>
            Accepted teams only. Preview before publishing; publication locks
            the draw.
          </p>
          <form
            className="auth-fields"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void act("draft", {
                tournamentId: eventId,
                method: f.get("method"),
                order,
                revision: current?.revision ?? 0,
                reason: f.get("reason"),
              });
            }}
          >
            <label>
              Draw method
              <select name="method" aria-label="Draw method">
                <option value="random">Recorded random draw</option>
                <option value="seeded">Seed order</option>
                <option value="manual">Manual order</option>
              </select>
            </label>
            <ol className="seed-order">
              {order.map((id, index) => (
                <li key={id}>
                  {entries.find((e) => e.id === id)?.name}
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Move up ${entries.find((entry) => entry.id === id)?.name ?? "team"}`}
                    disabled={!index || busy}
                    onClick={() => {
                      const next = [...order];
                      [next[index - 1], next[index]] = [
                        next[index],
                        next[index - 1],
                      ];
                      setOrder(next);
                    }}
                  >
                    Move up
                  </button>
                </li>
              ))}
            </ol>
            {reason}
            <button
              className="button"
              disabled={busy || !!current?.publishedAt}
            >
              Generate draw preview
            </button>
          </form>
          {draws.some((d) => d.publishedAt && !d.supersededAt) && (
            <form
              className="auth-fields"
              onSubmit={(e) => {
                e.preventDefault();
                const source = draws.find(
                  (d) => d.publishedAt && !d.supersededAt,
                )!;
                const f = new FormData(e.currentTarget);
                void act("rebalance", {
                  tournamentId: eventId,
                  replaceDrawId: source.id,
                  revision: source.revision,
                  method: source.method,
                  order,
                  reason: f.get("reason"),
                });
              }}
            >
              <h3>Replace an unstarted draw</h3>
              <p>
                Preview new pairings first. Publication cancels the previous
                matches, keeps their history and requires fresh schedules and
                staff assignments. No new entries are added.
              </p>
              {reason}
              <button className="button secondary" disabled={busy}>
                Preview replacement
              </button>
            </form>
          )}
          {draws.map((d) => (
            <article className="admin-panel" key={d.id}>
              <h3>
                Draw v{d.revision} /{" "}
                {d.supersededAt
                  ? "Superseded"
                  : d.publishedAt
                    ? "Published and locked"
                    : "Draft"}{" "}
                / {d.method}
              </h3>
              {d.inputs.replacement && (
                <p role="status">
                  Replaces {d.inputs.replacement.matches.length} unstarted
                  matches. Prior match links remain cancelled; schedules and
                  staff must be reassigned. Changed match details require a
                  fresh preview.
                </p>
              )}
              <ol className="draw-sheet">
                {d.inputs.plan.map((p) => (
                  <li key={p.ordinal}>
                    <small>Round {p.round}, match {p.ordinal}:</small>{" "}
                    {p.slots
                      .map((s) =>
                        s.bye
                          ? "Bye"
                          : s.entryId
                            ? entries.find((e) => e.id === s.entryId)?.name
                            : `Placement ${s.placement} from match ${s.source}`,
                      )
                      .join(" vs ")}
                  </li>
                ))}
              </ol>
              {!d.publishedAt && d.id === current?.id && (
                <form
                  className="auth-fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act("publish", {
                      tournamentId: eventId,
                      drawId: d.id,
                      revision: d.revision,
                      reason: new FormData(e.currentTarget).get("reason"),
                    });
                  }}
                >
                  {reason}
                  <button className="button secondary" disabled={busy}>
                    Publish reviewed draw
                  </button>
                </form>
              )}
            </article>
          ))}
        </details>
      )}
      {schedule && (
        <section>
          <h2>Match schedule.</h2>
          <p className="muted">
            Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}.
            Room credentials are private.
          </p>
          <div className="catalogue-grid">
            {schedule.items.map((m) => (
              <article className="catalogue-card" key={m.id}>
                <h3>Match {m.ordinal}</h3>
                <Link href={`/matches/${m.id}`}>
                  Public match page
                </Link>
                <p>
                  {schedule.slots
                    .filter((s) => s.matchId === m.id)
                    .map(
                      (s) =>
                        s.name ??
                        (s.bye
                          ? "Bye"
                          : `Qualification place ${s.sourcePlacement}`),
                    )
                    .join(" / ")}
                </p>
                <p>
                  {m.scheduledAt
                    ? new Date(m.scheduledAt).toLocaleString()
                    : "Unscheduled"}{" "}
                  / {m.state.replaceAll("_", " ")}
                </p>
                <button
                  className="button secondary"
                  onClick={() => void match(m.id)}
                >
                  Open match
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {detail && (
        <section className="catalogue-profile">
          <h2>Match {detail.match.ordinal}</h2>
          <p>{detail.match.state.replaceAll("_", " ")}</p>
          {detail.room && (
            <div className="auth-notice">
              <strong>Private room details</strong>
              <p style={{ whiteSpace: "pre-wrap" }}>{detail.room}</p>
            </div>
          )}
          <ul>
            {detail.participants.map((p) => (
              <li key={p.id}>
                Position {p.position} / {p.attendance}:{" "}
                {detail.lineups
                  .filter((l) => l.participantId === p.id)
                  .map((l) => l.name)
                  .join(", ")}
              </li>
            ))}
          </ul>
          {detail.canManage && (
            <>
              <p>{detail.notes}</p>
              <Link href="/organiser">
                Assign hosts, auditors and broadcasters
              </Link>
              <details>
                <summary>Schedule or reschedule</summary>
                <form
                  className="auth-fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void act("schedule", {
                      matchId: detail.match.id,
                      version: detail.match.version,
                      startsAt: new Date(
                        String(f.get("startsAt")),
                      ).toISOString(),
                      durationMinutes: Number(f.get("durationMinutes")),
                      preparationMinutes: Number(f.get("preparationMinutes")),
                      resource: f.get("resource"),
                      reason: f.get("reason"),
                    });
                  }}
                >
                  <label>
                    Local start time
                    <input type="datetime-local" name="startsAt" required />
                  </label>
                  <label>
                    Duration (minutes)
                    <input
                      type="number"
                      name="durationMinutes"
                      min={1}
                      max={1440}
                      defaultValue={30}
                      required
                    />
                  </label>
                  <label>
                    Preparation buffer (minutes)
                    <input
                      type="number"
                      name="preparationMinutes"
                      min={0}
                      max={120}
                      defaultValue={10}
                      required
                    />
                  </label>
                  <label>
                    Production resource
                    <input
                      name="resource"
                      maxLength={80}
                      placeholder="Desk or broadcast station"
                    />
                  </label>
                  {reason}
                  <button className="button" disabled={busy}>
                    Save schedule
                  </button>
                </form>
              </details>
              <details>
                <summary>Private room and staff notes</summary>
                <form
                  className="auth-fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act("command", {
                      matchId: detail.match.id,
                      version: detail.match.version,
                      action: "details",
                      ...Object.fromEntries(new FormData(e.currentTarget)),
                    });
                  }}
                >
                  <label>
                    Manual room details
                    <textarea
                      name="room"
                      maxLength={3000}
                      defaultValue={detail.room ?? ""}
                    />
                  </label>
                  <label>
                    Staff notes
                    <textarea
                      name="notes"
                      maxLength={3000}
                      defaultValue={detail.notes ?? ""}
                    />
                  </label>
                  {reason}
                  <button className="button secondary" disabled={busy}>
                    Save private details
                  </button>
                </form>
              </details>
              <form
                className="auth-fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act("command", {
                    matchId: detail.match.id,
                    version: detail.match.version,
                    action: "attendance",
                    ...Object.fromEntries(new FormData(e.currentTarget)),
                  });
                }}
              >
                <label>
                  Participant
                  <select
                    name="participantId"
                    aria-label="Attendance participant"
                  >
                    {detail.participants.map((p) => (
                      <option key={p.id} value={p.id}>
                        Position {p.position}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Attendance
                  <select name="attendance">
                    <option value="present">Present</option>
                    <option value="absent">Absent</option>
                    <option value="excused">Excused</option>
                  </select>
                </label>
                {reason}
                <button
                  className="button secondary"
                  disabled={busy || !detail.participants.length}
                >
                  Record attendance
                </button>
              </form>
              <form
                className="auth-fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act("command", {
                    matchId: detail.match.id,
                    version: detail.match.version,
                    ...Object.fromEntries(new FormData(e.currentTarget)),
                  });
                }}
              >
                <label>
                  Match action
                  <select name="action">
                    <option value="start">Start match</option>
                    <option value="end">End play / awaiting results</option>
                    <option value="interrupt">Interrupt / review</option>
                    <option value="forfeit">Forfeit / scoring review</option>
                    <option value="no_show">No-show / scoring review</option>
                    <option value="cancel">Cancel match</option>
                  </select>
                </label>
                {reason}
                <button className="button" disabled={busy}>
                  Record match action
                </button>
              </form>
            </>
          )}
        </section>
      )}
    </div>
  );
}
