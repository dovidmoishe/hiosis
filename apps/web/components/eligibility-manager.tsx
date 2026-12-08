"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { catalogueRequest, type Title } from "@/lib/catalogue-client";
import {
  competitionRequest as api,
  message,
  type Readiness,
} from "@/lib/competition-client";
import { ReadinessResult } from "./readiness";
import { VerifyStaff } from "./admin-controls";
import { DisclosureIcon } from "./icons";
import { MAX_TIMER_MS } from "@/lib/timers";
const defaults = {
  schemaVersion: 1,
  mode: "preparation",
  minAccountAgeDays: 0,
  profileComplete: true,
  confirmedHandle: false,
  minVerifiedMatches: 0,
  minActivityPoints: 0,
  pointsPerMatch: 1,
  minActiveMembers: 0,
  activeWithinDays: 60,
  categories: ["official", "community", "publisher"],
  qualifierMode: "none",
  qualifierIds: [] as string[],
};
type Event = { id: string; name: string; gameId: string };
type Policy = {
  id: string;
  revision: number;
  requirements: typeof defaults;
  publishedAt: string;
};
type Case = {
  id: string;
  teamName: string;
  checkpoint: string;
  reason: string;
};
type Roster = {
  id: string;
  teamId: string;
  teamName: string;
  revision: number;
  registered: { userId: string; name: string }[];
  bench: { userId: string; name: string }[];
};
export function EligibilityManager() {
  const [qualifiers, setQualifiers] = useState<
    { id: string; name: string; category: string }[]
  >([]);
  const [titles, setTitles] = useState<Title[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [global, setGlobal] = useState(false);
  const [until, setUntil] = useState("");
  const [gameId, setGameId] = useState("");
  const [eventId, setEventId] = useState("");
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [cases, setCases] = useState<Case[]>([]);
  const [rosters, setRosters] = useState<Roster[]>([]);
  const [entryId, setEntryId] = useState("");
  const [decision, setDecision] = useState<Readiness | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const [busy, setBusy] = useState(false);
  async function workspace() {
    const d = await api<{
      gameManagement: boolean;
      tournaments: Event[];
      verifiedUntil: string;
    }>("eligibility", "workspace");
    setGlobal(d.gameManagement);
    setEvents(d.tournaments);
    setUntil(d.verifiedUntil);
    setError("");
  }
  useEffect(() => {
    let active = true;
    api<{
      gameManagement: boolean;
      tournaments: Event[];
      verifiedUntil: string;
    }>("eligibility", "workspace")
      .then((d) => {
        if (active) {
          setGlobal(d.gameManagement);
          setEvents(d.tournaments);
          setUntil(d.verifiedUntil);
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    catalogueRequest<{ items: Title[] }>("titles")
      .then((d) => {
        if (active) setTitles(d.items);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      setEvents([]);
      setGlobal(false);
      setPolicies([]);
      setCases([]);
      setRosters([]);
      setDecision(null);
      setUntil("");
      setError("Verify your passkey to continue.");
    };
    const check = () => {
      clearTimeout(timer);
      if (!until) return;
      const left = Date.parse(until) - Date.now();
      if (left <= 0) clear();
      else timer = setTimeout(check, Math.min(left, MAX_TIMER_MS));
    };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, [until]);
  async function loadScope(gid: string, tid: string) {
    setBusy(true);
    setError("");
    setPolicies([]);
    setCases([]);
    setRosters([]);
    setEntryId("");
    setDecision(null);
    try {
      setQualifiers(
        (
          await api<{
            items: { id: string; name: string; category: string }[];
          }>("eligibility", `qualifiers?gameId=${gid}`)
        ).items,
      );
      const d = await api<{ items: Policy[] }>("eligibility", "history", {
        gameId: gid,
        ...(tid ? { tournamentId: tid } : {}),
      });
      setPolicies(d.items);
      if (tid) {
        setCases(
          (
            await api<{ items: Case[] }>("eligibility", "cases", {
              tournamentId: tid,
            })
          ).items,
        );
        setRosters(
          (
            await api<{ items: Roster[] }>("teams", "staff-rosters", {
              tournamentId: tid,
            })
          ).items,
        );
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const selectedEvent = events.find((e) => e.id === eventId);
  const roster = rosters.find((r) => r.id === entryId);
  const previous = policies[0];
  const req =
    previous?.requirements.schemaVersion === 1
      ? previous.requirements
      : defaults;
  return (
    <div className="catalogue-workspace" aria-busy={busy}>
      {error && (
        <div className="auth-error" role="alert">
          {error}
          <VerifyStaff
            onVerified={() =>
              void workspace().catch((e) => setError(message(e)))
            }
          />
          <Link href="/sign-in">Sign in again</Link>
        </div>
      )}
      {notice && (
        <p className={needsReview ? "auth-notice" : "success-notice"} role="status">
          {notice}
        </p>
      )}
      {global && (
        <label className="auth-fields">
          Title policy
          <select
            aria-label="Title policy"
            disabled={busy}
            value={eventId ? "" : gameId}
            onChange={(e) => {
              setGameId(e.target.value);
              setEventId("");
              if (e.target.value) void loadScope(e.target.value, "");
            }}
          >
            <option value="">Choose a title</option>
            {titles.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="auth-fields">
        Tournament policy
        <select
          aria-label="Tournament policy"
          disabled={busy}
          value={eventId}
          onChange={(e) => {
            setEventId(e.target.value);
            const event = events.find((t) => t.id === e.target.value);
            if (event) {
              setGameId(event.gameId);
              void loadScope(event.gameId, event.id);
            }
          }}
        >
          <option value="">Choose an authorised tournament</option>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      {gameId && (global || selectedEvent) && (
        <section className="admin-panel">
          <h2>Publish requirements.</h2>
          <p className="muted">
            {previous
              ? `Current revision ${previous.revision}. Publishing creates a new version.`
              : "No policy published in this scope yet."}{" "}
            Existing competition rule versions keep their selected policy.
          </p>
          <form
            key={`${gameId}-${eventId}-${previous?.revision ?? 0}`}
            className="auth-fields"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const requirements: Record<string, unknown> = {
                schemaVersion: 1,
                mode: f.get("mode"),
                profileComplete: f.has("profileComplete"),
                confirmedHandle: f.has("confirmedHandle"),
                categories: f.getAll("categories"),
                qualifierMode: f.get("qualifierMode"),
                qualifierIds:
                  f.get("qualifierMode") === "none"
                    ? []
                    : f.getAll("qualifierIds"),
              };
              for (const key of [
                "minAccountAgeDays",
                "minVerifiedMatches",
                "minActivityPoints",
                "pointsPerMatch",
                "minActiveMembers",
                "activeWithinDays",
              ])
                requirements[key] = Number(f.get(key));
              setBusy(true);
              setError("");
              try {
                const published = await api<{ revision: number }>("eligibility", "policies", {
                  gameId,
                  ...(eventId ? { tournamentId: eventId } : {}),
                  expectedRevision: previous?.revision ?? 0,
                  requirements,
                  reason: f.get("reason"),
                });
                await loadScope(gameId, eventId);
                setNeedsReview(false);
                setNotice(`Requirements published as revision ${published.revision}.`);
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Policy mode
              <select
                name="mode"
                aria-label="Policy mode"
                defaultValue={req.mode}
              >
                <option value="preparation">
                  Preparation / newcomer entry
                </option>
                <option value="championship">
                  Championship / earned activity
                </option>
              </select>
            </label>
            <div className="catalogue-form-grid">
              {[
                ["minAccountAgeDays", "Minimum account age (days)", 0, 3650],
                ["minVerifiedMatches", "Verified matches required", 0, 100000],
                [
                  "minActivityPoints",
                  "Participation points required",
                  0,
                  10000000,
                ],
                ["pointsPerMatch", "Points per verified played match", 1, 100],
                [
                  "minActiveMembers",
                  "Required active members (0 uses title)",
                  0,
                  100,
                ],
                ["activeWithinDays", "Active match window (days)", 1, 3650],
              ].map(([key, label, min, max]) => (
                <label key={key}>
                  {label}
                  <input
                    name={String(key)}
                    type="number"
                    step={1}
                    min={min}
                    max={max}
                    required
                    defaultValue={Number(req[key as keyof typeof req])}
                  />
                </label>
              ))}
            </div>
            <fieldset className="catalogue-formats">
              <legend>Player preparation</legend>
              <label>
                <input
                  type="checkbox"
                  name="profileComplete"
                  defaultChecked={req.profileComplete}
                />
                Completed profile
              </label>
              <label>
                <input
                  type="checkbox"
                  name="confirmedHandle"
                  defaultChecked={req.confirmedHandle}
                />
                Staff-confirmed handle
              </label>
            </fieldset>
            <fieldset className="catalogue-formats">
              <legend>Allowed activity categories</legend>
              {["official", "community", "publisher"].map((c) => (
                <label key={c}>
                  <input
                    type="checkbox"
                    name="categories"
                    value={c}
                    defaultChecked={req.categories.includes(c)}
                  />
                  {c}
                </label>
              ))}
            </fieldset>
            <label>
              Qualifier evidence
              <select
                name="qualifierMode"
                aria-label="Qualifier evidence"
                defaultValue={req.qualifierMode}
              >
                <option value="none">No qualifier requirement</option>
                <option value="participated">
                  Verified participation in each listed event
                </option>
                <option value="qualified">
                  Published qualification in each listed event
                </option>
              </select>
            </label>
            <label>
              Qualifying events
              <select
                name="qualifierIds"
                aria-label="Qualifying events"
                multiple
                size={4}
                defaultValue={req.qualifierIds}
              >
                {qualifiers
                  .filter((q) => q.id !== eventId)
                  .map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name} / {q.category}
                    </option>
                  ))}
              </select>
            </label>
            <p className="muted">
              Preparation policies require zero prior matches, points, account
              age and qualifiers. Suspension rules always apply. Points come
              only from verified played matches.
            </p>
            <p className="policy-scope">
              <span>Publishing for <strong>{selectedEvent?.name ?? titles.find((t) => t.id === gameId)?.name}</strong> · {previous ? `Current revision ${previous.revision}` : "First revision"}</span>
            </p>
            <label>
              Publication reason
              <input name="reason" required minLength={8} maxLength={500} />
            </label>
            <button className="button" disabled={busy}>
              Publish requirements
            </button>
          </form>
          <details>
            <summary>
              Policy history
              <DisclosureIcon />
            </summary>
            {policies.map((p) => (
              <p key={p.id}>
                Revision {p.revision} / {p.requirements.mode ?? "legacy"} /{" "}
                {new Date(p.publishedAt).toLocaleString()}
              </p>
            ))}
          </details>
        </section>
      )}
      {selectedEvent && (
        <section className="admin-panel">
          <h2>Readiness review cases.</h2>
          {!cases.length && <p>No open readiness cases.</p>}
          {cases.map((c) => (
            <article className="team-inbox-item" key={c.id}>
              <h3>{c.teamName}</h3>
              <p>
                {c.checkpoint} / {c.reason}
              </p>
              <form
                className="auth-fields"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    const d = await api<Readiness & { state: string }>(
                      "eligibility",
                      "resolve",
                      {
                        id: c.id,
                        reason: new FormData(e.currentTarget).get("reason"),
                      },
                    );
                    setNeedsReview(d.state !== "resolved");
                    setNotice(
                      d.state === "resolved"
                        ? "Readiness case resolved with fresh evidence."
                        : "Still blocked. Requirements must be completed.",
                    );
                    if (d.evaluation) setDecision({ ...d, holds: [] });
                    setCases(
                      (
                        await api<{ items: Case[] }>("eligibility", "cases", {
                          tournamentId: eventId,
                        })
                      ).items,
                    );
                    setError("");
                  } catch (e) {
                    setError(message(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  Resolution reason
                  <input name="reason" required minLength={8} maxLength={500} />
                </label>
                <button className="button secondary" disabled={busy}>
                  Recheck & resolve
                </button>
              </form>
            </article>
          ))}
        </section>
      )}
      {selectedEvent && (
        <section className="admin-panel">
          <h2>Reviewed roster substitutions.</h2>
          <label>
            Accepted entry
            <select
              aria-label="Accepted entry"
              value={entryId}
              disabled={busy}
              onChange={(e) => setEntryId(e.target.value)}
            >
              <option value="">Choose an entry</option>
              {rosters.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.teamName} / roster v{r.revision}
                </option>
              ))}
            </select>
          </label>
          {roster && (
            <form
              className="auth-fields"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  const d = await api<{
                    message: string;
                    decision?: Readiness;
                  }>("teams", "substitute", {
                    ...Object.fromEntries(new FormData(e.currentTarget)),
                    entryId: roster.id,
                    revision: roster.revision,
                  });
                  setNeedsReview(false);
                  setNotice(d.message);
                  if (d.decision) setDecision({ ...d.decision, holds: [] });
                  setRosters(
                    (
                      await api<{ items: Roster[] }>("teams", "staff-rosters", {
                        tournamentId: eventId,
                      })
                    ).items,
                  );
                  setError("");
                } catch (e) {
                  setError(message(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                Registered player out
                <select
                  name="outUserId"
                  aria-label="Registered player out"
                  required
                >
                  {roster.registered.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Existing team member in
                <select
                  name="inUserId"
                  aria-label="Existing team member in"
                  required
                >
                  <option value="">Choose a bench player</option>
                  {roster.bench.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted">
                Requires explicit published substitution rules. Started/played
                lineups are preserved; ineligible replacements are held.
              </p>
              <label>
                Substitution reason
                <input name="reason" required minLength={8} maxLength={500} />
              </label>
              <button className="button" disabled={busy}>
                Approve substitution
              </button>
            </form>
          )}
        </section>
      )}
      {decision && <ReadinessResult data={decision} />}
    </div>
  );
}
