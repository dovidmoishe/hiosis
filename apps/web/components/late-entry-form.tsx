"use client";
import { useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
export function LateEntryForm({
  gameId,
  tournamentId,
  onSaved,
}: {
  gameId: string;
  tournamentId: string;
  onSaved: () => void;
}) {
  const [query, setQuery] = useState(""),
    [teams, setTeams] = useState<{ id: string; name: string }[]>([]),
    [team, setTeam] = useState(""),
    [roster, setRoster] = useState<
      { userId: string; name: string; leftAt: string | null }[]
    >([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  async function search() {
    setBusy(true);
    try {
      setTeams(
        (
          await api<{ items: typeof teams }>(
            "teams",
            `discover?gameId=${gameId}&query=${encodeURIComponent(query)}`,
          )
        ).items,
      );
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function choose(id: string) {
    setTeam(id);
    setRoster([]);
    if (!id) return;
    setBusy(true);
    try {
      setRoster(
        (
          await api<{ roster: typeof roster }>("teams", `detail/${id}`)
        ).roster.filter((p) => !p.leftAt),
      );
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Authorise a late application</summary>
      <p className="muted">
        Platform staff only. Eligibility and capacity still apply. A published
        draw cannot accept new entries.
      </p>
      <label>
        Find an active team
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={80}
          disabled={busy}
        />
      </label>
      <button
        className="button secondary"
        disabled={busy}
        onClick={() => void search()}
      >
        Find team
      </button>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <form
        className="auth-fields"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          setBusy(true);
          void api<{ blocked?: boolean }>("competitions", "apply", {
            id: tournamentId,
            teamId: team,
            rosterUserIds: fields.getAll("rosterUserIds"),
            late: true,
            reason: fields.get("reason"),
          })
            .then((d) => {
              setNotice(
                d.blocked
                  ? "Eligibility needs review. No entry was accepted."
                  : "Late application recorded for organiser review.",
              );
              setError("");
              if (!d.blocked) onSaved();
            })
            .catch((e) => setError(message(e)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Team
          <select
            aria-label="Late application team"
            value={team}
            disabled={busy}
            onChange={(e) => void choose(e.target.value)}
            required
          >
            <option value="">Choose a team</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Proposed competition roster</legend>
          {roster.map((p) => (
            <label key={p.userId}>
              <input
                type="checkbox"
                name="rosterUserIds"
                value={p.userId}
                defaultChecked
              />
              {p.name}
            </label>
          ))}
        </fieldset>
        <label>
          Override reason
          <textarea name="reason" minLength={8} maxLength={500} required />
        </label>
        <button className="button" disabled={busy || !roster.length}>
          Record late application
        </button>
      </form>
    </details>
  );
}
