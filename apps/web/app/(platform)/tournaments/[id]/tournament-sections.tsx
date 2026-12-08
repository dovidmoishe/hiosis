"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import styles from "./tournament.module.css";

const labels = {
  schedule: "Matches",
  standings: "Standings",
  teams: "Teams",
  rules: "Event info",
};
type View = keyof typeof labels;

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  window.addEventListener("popstate", update);
  return () => {
    window.removeEventListener("hashchange", update);
    window.removeEventListener("popstate", update);
  };
}

export function TournamentSections({
  initial,
  panels,
}: {
  initial: View;
  panels: Record<View, ReactNode>;
}) {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => "",
  );
  const active = Object.hasOwn(labels, hash) ? (hash as View) : initial;
  const views = Object.keys(labels) as View[];
  return (
    <div className={styles.sections}>
      <nav aria-label="Tournament sections">
        {views.map((view) => (
          <a
            key={view}
            id={view}
            href={`#${view}`}
            aria-current={active === view ? "location" : undefined}
          >
            {labels[view]}
          </a>
        ))}
      </nav>
      {panels[active]}
    </div>
  );
}
