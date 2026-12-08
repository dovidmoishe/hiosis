"use client";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { MatchPicker } from "./match-picker";
import { VerifyStaff } from "./admin-controls";
type Case = {
  id: string;
  version: number;
  reason: string;
  state: string;
  deadlineAt: string;
  resultRevisionId: string;
  rulings: {
    revision: number;
    decision: string;
    reason: string;
    createdAt: string;
  }[];
};
type Impact = {
  fingerprint: string;
  descendants: { id: string; state: string; startedAt: string | null }[];
  standings: unknown[];
  progression: unknown[];
  awards: unknown[];
  requiresExplicitRuling: boolean;
  result: { id: string; state: string; revision: number }[];
};
type Work = {
  participants: { id: string; name: string }[];
  revisions: { id: string; state: string; revision: number }[];
  sourceResultId: string;
};
export function ReviewWorkspace() {
  const [matchId, setMatch] = useState(""),
    [cases, setCases] = useState<Case[]>([]),
    [staff, setStaff] = useState(false),
    [auditor, setAuditor] = useState(false),
    [selected, setSelected] = useState<Case | null>(null),
    [impact, setImpact] = useState<Impact | null>(null),
    [work, setWork] = useState<Work | null>(null),
    [teams, setTeams] = useState<{ id: string; name: string }[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const epoch = useRef(0),
    expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function expire() {
    epoch.current++;
    setCases([]);
    setSelected(null);
    setImpact(null);
    setWork(null);
    setStaff(false);
    setAuditor(false);
    setNotice("");
  }
  useEffect(() => {
    api<{ teams: typeof teams }>("teams", "workspace")
      .then((d) => setTeams(d.teams))
      .catch(() => {});
    const clear = () => {
      epoch.current++;
      setStaff(false);
      setAuditor(false);
      setCases([]);
      setSelected(null);
      setImpact(null);
      setWork(null);
      setTeams([]);
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      // This intentionally invalidates async requests; the ref is not a DOM node.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      epoch.current++;
      if (expiryTimer.current) clearTimeout(expiryTimer.current);
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, []);
  async function load(id: string) {
    const stamp = ++epoch.current;
    if (expiryTimer.current) clearTimeout(expiryTimer.current);
    setStaff(false);
    setAuditor(false);
    setMatch(id);
    setSelected(null);
    setImpact(null);
    setWork(null);
    setCases([]);
    if (!id) return;
    try {
      const d = await api<{
        items: Case[];
        staff: boolean;
        auditor: boolean;
        viewExpiresAt: string | null;
      }>("reviews", `match/${id}`);
      if (stamp !== epoch.current) return;
      if (d.viewExpiresAt) {
        const remaining = Date.parse(d.viewExpiresAt) - Date.now();
        if (remaining <= 0) {
          expire();
          return;
        }
        expiryTimer.current = setTimeout(expire, remaining);
      }
      setCases(d.items);
      setStaff(d.staff);
      setAuditor(d.auditor);
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }
  async function select(c: Case) {
    const stamp = ++epoch.current;
    setSelected(c);
    setImpact(null);
    setWork(null);
    try {
      if (staff) {
        const d = await api<Impact>("reviews", `impact/${c.id}`);
        if (stamp !== epoch.current) return;
        setImpact(d);
      }
      if (auditor) {
        const d = await api<Work>("reviews", `work/${c.id}`);
        if (stamp !== epoch.current) return;
        setWork(d);
      }
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }
  const casesHeading = useRef<HTMLHeadingElement>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  useEffect(() => {
    if (!focusTarget) return;
    const target = document.getElementById(focusTarget) ?? casesHeading.current;
    target?.focus();
  }, [focusTarget]);
  async function act(path: string, body: unknown) {
    setBusy(true);
    setFocusTarget(null);
    try {
      await api("reviews", path, body);
      setNotice("Review action recorded.");
      await load(matchId);
      setFocusTarget(selected ? `review-case-${selected.id}` : "review-cases");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="review-layout">
      <section className="panel">
        <div className="workspace-heading">
          <h2>Match reviews</h2>
          <VerifyStaff onVerified={() => void load(matchId)} />
        </div>
        <MatchPicker onSelect={(id) => void load(id)} />
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {matchId && (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              void act("appeal", {
                matchId,
                teamId: d.get("teamId") || undefined,
                reason: d.get("reason"),
              });
            }}
          >
            <label>
              Appeal for
              <select aria-label="Appeal for" name="teamId" required={!staff}>
                <option value="">
                  {staff ? "Assigned staff review" : "Choose your team"}
                </option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              What needs review?
              <textarea name="reason" minLength={8} maxLength={500} required />
            </label>
            <p className="muted">
              Team appeals follow the published deadline. Staff enter results
              from observation.
            </p>
            <button className="button" disabled={busy}>
              Open review
            </button>
          </form>
        )}
      </section>
      <section className="panel">
        <h2 id="review-cases" ref={casesHeading} tabIndex={-1}>Cases</h2>
        {!cases.length && (
          <p className="muted">No visible cases for this match.</p>
        )}
        {cases.map((c) => (
          <button
            className="review-case"
            id={`review-case-${c.id}`}
            key={c.id}
            onClick={() => void select(c)}
            aria-pressed={selected?.id === c.id}
          >
            <strong>{c.state.replaceAll("_", " ")}</strong>
            <span>{c.reason}</span>
            <small>
              Appeal deadline {new Date(c.deadlineAt).toLocaleString()}
            </small>
          </button>
        ))}
        {selected && (
          <>
            <h3>Review actions</h3>
            {selected.rulings.length > 0 && (
              <ol className="ruling-history">
                {selected.rulings.map((r) => (
                  <li key={r.revision}>
                    <strong>{r.decision.replaceAll("_", " ")}</strong>
                    <p>{r.reason}</p>
                    <small>{new Date(r.createdAt).toLocaleString()}</small>
                  </li>
                ))}
              </ol>
            )}
            {impact && (
              <div className="impact-summary">
                <p>
                  {impact.descendants.length} downstream matches /{" "}
                  {impact.standings.length} standings / {impact.awards.length}{" "}
                  awards
                </p>
                {impact.requiresExplicitRuling && (
                  <p role="status">
                    Played downstream matches need an explicit ruling. Their
                    records remain intact.
                  </p>
                )}
              </div>
            )}
            {staff && (
              <form
                className="auth-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  void act(selected.state === "open" ? "claim" : "rule", {
                    id: selected.id,
                    version: selected.version,
                    reason: d.get("reason"),
                    ...(selected.state !== "open"
                      ? {
                          fingerprint: impact?.fingerprint,
                          decision: d.get("decision"),
                        }
                      : {}),
                  });
                }}
              >
                {selected.state !== "open" && (
                  <label>
                    Decision
                    <select aria-label="Decision" name="decision">
                      <option value="uphold">Uphold original result</option>
                      <option value="escalate">Escalate and retain hold</option>
                      <option value="correction_required">
                        Correction required / retain hold
                      </option>
                    </select>
                  </label>
                )}
                <label>
                  Decision reason
                  <textarea
                    name="reason"
                    minLength={8}
                    maxLength={500}
                    required
                  />
                </label>
                <button
                  className="button"
                  disabled={
                    busy ||
                    !["open", "under_review", "escalated"].includes(
                      selected.state,
                    ) ||
                    (!impact && selected.state !== "open")
                  }
                >
                  {selected.state === "open"
                    ? "Claim and hold"
                    : "Record ruling"}
                </button>
              </form>
            )}
            {staff &&
              impact &&
              ["under_review", "escalated"].includes(selected.state) && (
                <details>
                  <summary>Publish verified correction</summary>
                  <form
                    className="auth-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      void act("apply", {
                        id: selected.id,
                        version: selected.version,
                        fingerprint: impact.fingerprint,
                        resultId: d.get("resultId"),
                        reason: d.get("reason"),
                        replayDownstream: d.get("replay") === "on",
                      });
                    }}
                  >
                    <label>
                      Correction draft
                      <select name="resultId" required>
                        <option value="">Choose a draft</option>
                        {impact.result
                          .filter((r) => r.state === "draft")
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              Revision {r.revision}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      <input type="checkbox" name="replay" />
                      Cancel affected downstream matches and create replacement
                      replays
                    </label>
                    <p className="muted">
                      Earlier results remain in history. Played downstream
                      matches require fresh observation and verification. Stop
                      active broadcasts first. The reviewer also needs a
                      separate verifier assignment.
                    </p>
                    <label>
                      Ruling reason
                      <textarea
                        name="reason"
                        minLength={8}
                        maxLength={500}
                        required
                      />
                    </label>
                    <button className="button" disabled={busy}>
                      Verify and publish correction
                    </button>
                  </form>
                </details>
              )}
            {auditor &&
              work &&
              ["under_review", "escalated"].includes(selected.state) && (
                <details>
                  <summary>Prepare a correction</summary>
                  <p className="muted">
                    An independent verifier publishes the correction after
                    reviewing its downstream impact.
                  </p>
                  <form
                    className="auth-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      void act("draft", {
                        id: selected.id,
                        version: selected.version,
                        sourceResultId: work.sourceResultId,
                        reason: d.get("reason"),
                        observation: d.get("observation"),
                        scores: work.participants.map((p) => ({
                          participantId: p.id,
                          outcome: d.get(`outcome-${p.id}`),
                          ...(d.get(`placement-${p.id}`)
                            ? { placement: Number(d.get(`placement-${p.id}`)) }
                            : {}),
                          ...(d.get(`score-${p.id}`)
                            ? { score: d.get(`score-${p.id}`) }
                            : {}),
                        })),
                      });
                    }}
                  >
                    {work.participants.map((p) => (
                      <fieldset key={p.id}>
                        <legend>{p.name}</legend>
                        <label>
                          Placement
                          <input
                            name={`placement-${p.id}`}
                            type="number"
                            min={1}
                            max={work.participants.length}
                          />
                        </label>
                        <label>
                          Score
                          <input
                            name={`score-${p.id}`}
                            inputMode="decimal"
                            pattern="[0-9]{1,14}([.][0-9]{1,6})?"
                          />
                        </label>
                        <label>
                          Outcome
                          <select name={`outcome-${p.id}`}>
                            {[
                              "win",
                              "loss",
                              "placed",
                              "forfeit",
                              "disqualified",
                              "cancelled",
                              "draw",
                            ].map((o) => (
                              <option key={o}>{o}</option>
                            ))}
                          </select>
                        </label>
                      </fieldset>
                    ))}
                    <label>
                      Staff observation
                      <textarea
                        name="observation"
                        required
                        minLength={8}
                        maxLength={4000}
                      />
                    </label>
                    <label>
                      Correction reason
                      <textarea
                        name="reason"
                        required
                        minLength={8}
                        maxLength={500}
                      />
                    </label>
                    <button className="button" disabled={busy}>
                      Save correction draft
                    </button>
                  </form>
                </details>
              )}
            {auditor &&
              work?.revisions
                .filter((r) => r.state === "draft")
                .map((r) => (
                  <form
                    className="auth-form"
                    key={r.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act("discard", {
                        id: selected.id,
                        version: selected.version,
                        resultId: r.id,
                        reason: new FormData(e.currentTarget).get("reason"),
                      });
                    }}
                  >
                    <p>Correction draft {r.revision}</p>
                    <label>
                      Discard reason
                      <input
                        name="reason"
                        minLength={8}
                        maxLength={500}
                        required
                      />
                    </label>
                    <button className="button secondary" disabled={busy}>
                      Discard draft
                    </button>
                  </form>
                ))}
          </>
        )}
      </section>
    </div>
  );
}
