"use client";

import { useId, useState } from "react";
import styles from "./waitlist.module.css";

const roles = [
  { value: "player", label: "Player" },
  { value: "organiser", label: "Organiser" },
  { value: "fan", label: "Fan" },
  { value: "studio", label: "Studio" },
] as const;

type State = { kind: "idle" } | { kind: "sending" } | { kind: "joined" } | { kind: "error"; message: string };

export function WaitlistForm() {
  const id = useId();
  const [role, setRole] = useState<(typeof roles)[number]["value"]>("player");
  const [state, setState] = useState<State>({ kind: "idle" });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setState({ kind: "sending" });
    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, role }),
      });
      if (response.ok) return setState({ kind: "joined" });
      const body = await response.json().catch(() => null);
      setState({ kind: "error", message: body?.error?.message ?? "Something went wrong. Try again." });
    } catch {
      setState({ kind: "error", message: "You look offline. Try again." });
    }
  }

  if (state.kind === "joined")
    return <div className={`${styles.form}`} role="status">
      <p className={styles.joined}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10.5 3.5 3.5 7.5-8" /></svg>
        You&rsquo;re on the list. We&rsquo;ll email you when your spot opens.
      </p>
    </div>;

  return <form className={`${styles.form}`} onSubmit={submit} aria-describedby={`${id}-note`}>
    <div className={styles.field}>
      <label htmlFor={`${id}-email`} className={styles.srOnly}>Email address</label>
      <input id={`${id}-email`} name="email" type="email" required autoComplete="email" inputMode="email" placeholder="you@email.com" maxLength={254} />
      <button type="submit" data-magnetic disabled={state.kind === "sending"}>
        {state.kind === "sending" ? "Requesting…" : "Request access"}
      </button>
    </div>
    <fieldset className={styles.roles}>
      <legend className={styles.rolesLabel}>Joining as</legend>
      {roles.map((item) => <label key={item.value} className={styles.role}>
        <input type="radio" name="role" value={item.value} checked={role === item.value} onChange={() => setRole(item.value)} />
        <span>{item.label}</span>
      </label>)}
    </fieldset>
    <p id={`${id}-note`} className={state.kind === "error" ? styles.error : styles.note} aria-live="polite">
      {state.kind === "error" ? state.message : "One email when your spot opens. No spam."}
    </p>
  </form>;
}
