"use client";
import { useEffect, useRef, useState } from "react";

export function StandingsScroll({ children }: { children: React.ReactNode }) {
  const region = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = region.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setOverflow(el.scrollWidth > el.clientWidth),
    );
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      {overflow && (
        <p className="field-help">
          Scroll horizontally to see all standings columns.
        </p>
      )}
      <div
        ref={region}
        className="public-table-scroll"
        role="region"
        aria-label="Published tournament standings"
        tabIndex={overflow ? 0 : undefined}
      >
        {children}
      </div>
    </>
  );
}
