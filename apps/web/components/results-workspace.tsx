"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { VerifyStaff } from "./admin-controls";
import { MatchPicker } from "./match-picker";
type Score = {
  participantId: string;
  placement: number;
  score: string;
  outcome: string;
};
type Revision = {
  id: string;
  revision: number;
  version: number;
  state: string;
  reason: string;
  enteredBy: string;
};
type Work = {
  match: { id: string; ordinal: number; state: string; version: number };
  format: string;
  auditor: boolean;
  verifier: boolean;
  participants: { id: string; name: string }[];
  revisions: Revision[];
  scores: (Score & { resultRevisionId: string; points: string })[];
  observations: { resultRevisionId: string; writtenObservation: string }[];
  viewExpiresAt: string;
};
export function ResultsWorkspace() {
  const epoch = useRef(0);
  const [matchId, setMatchId] = useState(""),
    [work, setWork] = useState<Work | null>(null),
    [scores, setScores] = useState<Score[]>([]),
    [observation, setObservation] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!work) return;
    const timer = setTimeout(
      () => {
        epoch.current++;
        setWork(null);
        setScores([]);
        setObservation("");
        setError("Verify your passkey again to view private results.");
      },
      Math.max(0, Date.parse(work.viewExpiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [work]);
  useEffect(() => {
    const clear = () => {
      epoch.current++;
      setWork(null);
      setScores([]);
      setObservation("");
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      // This counter invalidates requests; it is not a DOM ref.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      epoch.current++;
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, []);
  async function load(id: string) {
    const stamp = ++epoch.current;
    setWork(null);
    setScores([]);
    setObservation("");
    if (!id) return;
    try {
      const d = await api<Work>("results", `work/${id}`);
      if (stamp !== epoch.current) return;
      setWork(d);
      setScores(
        d.participants.map((p, index) => ({
          participantId: p.id,
          placement: index + 1,
          score: "0",
          outcome:
            d.format === "single_elimination"
              ? index
                ? "loss"
                : "win"
              : "placed",
        })),
      );
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }
  async function command(result: Revision, action: string) {
    setBusy(true);
    setError("");
    try {
      await api("results", "command", {
        resultId: result.id,
        version: result.version,
        action,
        reason,
      });
      setNotice(
        `Result ${action === "verify" ? "verified" : action === "submit" ? "submitted" : "rejected"}.`,
      );
      await load(matchId);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function draft(e: React.FormEvent) {
    e.preventDefault();
    if (!work) return;
    setBusy(true);
    setError("");
    try {
      await api("results", "draft", {
        matchId,
        version: work.match.version,
        scores,
        observation,
        reason,
      });
      setNotice("Draft saved. Submit it for independent verification.");
      await load(matchId);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <VerifyStaff onVerified={() => void load(matchId)} />
      <MatchPicker
        currentMatch={work?.match}
        disabled={busy}
        onSelect={(id) => {
          setMatchId(id);
          setNotice("");
          void load(id);
        }}
      />
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {work && (
        <div className="results-layout">
          <section className="panel">
            <div className="workspace-heading">
              <h2>Match {work.match.ordinal}</h2>
              <Link href={`/matches/${matchId}`}>Public match</Link>
            </div>
            <p>{work.match.state.replaceAll("_", " ")}</p>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void load(matchId)}
            >
              Refresh results
            </button>
            <label className="result-reason">
              Decision reason
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                minLength={8}
                maxLength={500}
                required
              />
            </label>
            {work.revisions.map((r) => (
              <article className="result-revision" key={r.id}>
                <h3>
                  Revision {r.revision} / {r.state}
                </h3>
                <div
                  className="public-table-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label={`Revision ${r.revision} scores`}
                >
                  <table className="public-table">
                    <caption className="sr-only">
                      Private result revision {r.revision}
                    </caption>
                    <thead>
                      <tr>
                        <th>Team</th>
                        <th>Place</th>
                        <th>Score</th>
                        <th>Points</th>
                        <th>Outcome</th>
                      </tr>
                    </thead>
                    <tbody>
                      {work.scores
                        .filter((s) => s.resultRevisionId === r.id)
                        .map((s) => (
                          <tr key={s.participantId}>
                            <th scope="row">
                              {
                                work.participants.find(
                                  (p) => p.id === s.participantId,
                                )?.name
                              }
                            </th>
                            <td>{s.placement}</td>
                            <td>{s.score}</td>
                            <td>{s.points}</td>
                            <td>{s.outcome}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <details>
                  <summary>Private observation</summary>
                  {work.observations
                    .filter((o) => o.resultRevisionId === r.id)
                    .map((o, index) => (
                      <p key={index}>{o.writtenObservation}</p>
                    ))}
                  <p>{r.reason}</p>
                </details>
                <div className="button-row">
                  {r.state === "draft" && work.auditor && (
                    <button
                      className="button"
                      disabled={busy || reason.trim().length < 8}
                      onClick={() => void command(r, "submit")}
                    >
                      Submit for verification
                    </button>
                  )}
                  {r.state === "submitted" && work.verifier && (
                    <button
                      className="button"
                      disabled={busy || reason.trim().length < 8}
                      onClick={() => void command(r, "verify")}
                    >
                      Verify result
                    </button>
                  )}
                  {["draft", "submitted"].includes(r.state) &&
                    work.verifier && (
                      <button
                        className="button secondary"
                        disabled={busy || reason.trim().length < 8}
                        onClick={() => void command(r, "reject")}
                      >
                        Return for correction
                      </button>
                    )}
                </div>
              </article>
            ))}
            {!work.revisions.length && <p>No result entered yet.</p>}
          </section>
          {work.auditor &&
            !work.revisions.some((r) =>
              ["draft", "submitted", "verified"].includes(r.state),
            ) && (
              <section className="panel">
                <h2>Record observed result</h2>
                <form className="auth-form" onSubmit={(e) => void draft(e)}>
                  {scores.map((s, index) => (
                    <fieldset key={s.participantId}>
                      <legend>
                        {
                          work.participants.find(
                            (p) => p.id === s.participantId,
                          )?.name
                        }
                      </legend>
                      <label>
                        Placement
                        <input
                          aria-label={`Placement for ${work.participants[index]?.name}`}
                          type="number"
                          min={1}
                          max={scores.length}
                          value={s.placement}
                          onChange={(e) =>
                            setScores(
                              scores.map((x, n) =>
                                n === index
                                  ? { ...x, placement: Number(e.target.value) }
                                  : x,
                              ),
                            )
                          }
                          required
                        />
                      </label>
                      <label>
                        Observed score
                        <input
                          inputMode="decimal"
                          value={s.score}
                          onChange={(e) =>
                            setScores(
                              scores.map((x, n) =>
                                n === index
                                  ? { ...x, score: e.target.value }
                                  : x,
                              ),
                            )
                          }
                          required
                        />
                      </label>
                      <label>
                        Outcome
                        <select
                          value={s.outcome}
                          onChange={(e) =>
                            setScores(
                              scores.map((x, n) =>
                                n === index
                                  ? { ...x, outcome: e.target.value }
                                  : x,
                              ),
                            )
                          }
                        >
                          {[
                            "win",
                            "loss",
                            "placed",
                            "forfeit",
                            "disqualified",
                          ].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </label>
                    </fieldset>
                  ))}
                  <label>
                    Private observation
                    <textarea
                      value={observation}
                      onChange={(e) => setObservation(e.target.value)}
                      minLength={8}
                      maxLength={4000}
                      required
                    />
                  </label>
                  <p className="muted">
                    Points follow the published rules. Public pages show
                    verified results only.
                  </p>
                  <button
                    className="button"
                    disabled={busy || reason.trim().length < 8}
                  >
                    Save draft
                  </button>
                </form>
              </section>
            )}
        </div>
      )}
    </>
  );
}
