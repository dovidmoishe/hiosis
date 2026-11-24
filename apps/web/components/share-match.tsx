"use client";
import { useState } from "react";
import { Icon } from "./icons";
export function ShareMatch({ matchId }: { matchId: string }) {
  const [notice, setNotice] = useState(""),
    [fallback, setFallback] = useState("");
  async function copy() {
    const link = `${window.location.origin}/matches/${matchId}`;
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Match link copied.");
      setFallback("");
    } catch {
      setFallback(link);
      setNotice("Copy the match link below.");
    }
  }
  return (
    <div className="match-share">
      <button
        type="button"
        className="button secondary small"
        onClick={() => void copy()}
      >
        Share match
        <Icon name="copy" />
      </button>
      <span role="status">{notice}</span>
      {fallback && (
        <input
          readOnly
          value={fallback}
          aria-label="Public match link"
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  );
}
