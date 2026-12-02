"use client";
import { useEffect, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
export function MatchPicker({
  onSelect,
  disabled = false,
}: {
  onSelect: (id: string) => void;
  disabled?: boolean;
}) {
  const [events, setEvents] = useState<{ id: string; name: string }[]>([]),
    [matches, setMatches] = useState<
      { id: string; ordinal: number; state: string }[]
    >([]),
    [error, setError] = useState("");
  useEffect(() => {
    api<{ items: typeof events }>("competitions", "list")
      .then((d) => setEvents(d.items))
      .catch((e) => setError(message(e)));
  }, []);
  async function load(id: string) {
    setMatches([]);
    onSelect("");
    if (!id) return;
    try {
      const d = await api<{ items: typeof matches }>(
        "operations",
        `public/${id}`,
      );
      setMatches(d.items);
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <div className="match-picker">
      <label>
        Tournament
        <select
          disabled={disabled}
          aria-label="Tournament"
          defaultValue=""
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
      <label>
        Match
        <select
          disabled={disabled}
          aria-label="Match"
          defaultValue=""
          key={matches.map((m) => m.id).join()}
          onChange={(e) => onSelect(e.target.value)}
        >
          <option value="">Choose a match</option>
          {matches.map((m) => (
            <option key={m.id} value={m.id}>
              Match {m.ordinal} / {m.state.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
    </div>
  );
}
