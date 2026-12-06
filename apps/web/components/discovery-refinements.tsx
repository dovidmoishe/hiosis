"use client";
import { useState } from "react";

export function DiscoveryRefinements({
  children,
  applied,
}: {
  children: React.ReactNode;
  applied: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="filter-toggle"
        type="button"
        aria-controls="refinements"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Filters{applied > 0 && ` (${applied} applied)`}
      </button>
      <div id="refinements" className="discovery-refinements" data-open={open}>
        {children}
      </div>
    </>
  );
}
