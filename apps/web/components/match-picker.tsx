"use client";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
export function MatchPicker({
  onSelect,
  disabled = false,
  currentMatch,
}: {
  onSelect: (id: string) => void;
  disabled?: boolean;
  currentMatch?: { id: string; state: string };
}) {
  const [events, setEvents] = useState<{ id: string; name: string }[]>([]),
    [matches, setMatches] = useState<
      { id: string; ordinal: number; state: string }[]
    >([]),
    [error, setError] = useState("");
  const selection = useRef(0);
  const [tournament, setTournament] = useState("");
  const [loadingMatches, setLoadingMatches] = useState(false);
  useEffect(() => {
    api<{ items: typeof events }>("competitions", "list")
      .then((d) => setEvents(d.items))
      .catch((e) => setError(message(e)));
  }, []);
  async function load(id: string) {
    const request = ++selection.current;
    setTournament(id);
    setLoadingMatches(Boolean(id));
    setError("");
    setMatches([]);
    onSelect("");
    if (!id) return;
    try {
      const d = await api<{ items: typeof matches }>(
        "operations",
        `public/${id}`,
      );
      if (request !== selection.current) return;
      setMatches(d.items);
      setError("");
    } catch (e) {
      if (request === selection.current) setError(message(e));
    } finally {
      if (request === selection.current) setLoadingMatches(false);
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
          disabled={disabled || !matches.length}
          aria-label="Match"
          defaultValue=""
          key={matches.map((m) => m.id).join()}
          onChange={(e) => onSelect(e.target.value)}
        >
          <option value="">
            {loadingMatches
              ? "Loading matches…"
              : !tournament
                ? "Choose a tournament first"
                : !matches.length
                  ? "No matches available"
                  : "Choose a match"}
          </option>
          {matches.map((m) => (
            <option key={m.id} value={m.id}>
              Match {m.ordinal} / {(currentMatch?.id === m.id ? currentMatch.state : m.state).replaceAll("_", " ")}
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
