"use client";
import { useSyncExternalStore } from "react";
const subscribe = () => () => {};
export function PublicTime({ value }: { value: string | null }) {
  const local = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  if (!value) return <span>Time to be announced</span>;
  const date = new Date(value);
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
        ...(!local ? { timeZone: "UTC" } : {}),
      }).format(date)}
    </time>
  );
}
