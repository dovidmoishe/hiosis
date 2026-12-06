"use client";
import { useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
export function RegistryPolicy({
  id,
  inactiveDays = 60,
  warningDays = 14,
}: {
  id: string;
  inactiveDays?: number;
  warningDays?: number;
}) {
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <details className="public-rule-disclosure">
      <summary>Team inactivity policy</summary>
      <form
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          setBusy(true);
          void api("lifecycle", "policy", {
            gameId: id,
            inactiveDays: Number(d.get("inactiveDays")),
            warningDays: Number(d.get("warningDays")),
            reason: d.get("reason"),
          })
            .then(() => {
              setNotice(
                "Policy saved. Existing warning deadlines remain preserved.",
              );
              setError("");
            })
            .catch((e) => setError(message(e)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Inactive after days
          <input
            type="number"
            name="inactiveDays"
            min={1}
            max={730}
            defaultValue={inactiveDays}
            required
          />
        </label>
        <label>
          Warning window in days
          <input
            type="number"
            name="warningDays"
            min={1}
            max={90}
            defaultValue={warningDays}
            required
          />
        </label>
        <label>
          Reason for inactivity policy change
          <input name="reason" minLength={8} maxLength={500} required />
        </label>
        <p>
          Accepted and live tournament entries protect the active slot.
          Historical records remain accessible.
        </p>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <button className="button" disabled={busy}>
          Save inactivity policy
        </button>
      </form>
    </details>
  );
}
