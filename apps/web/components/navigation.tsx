"use client";

import { useState } from "react";
import { Icon } from "./icons";
import Link from "next/link";
import { usePathname } from "next/navigation";

const groups = [
  {
    name: "Explore",
    links: [
      { href: "/arena", label: "Arena", icon: "arena" },
      { href: "/tournaments", label: "Tournaments", icon: "tournament" },
    ],
  },
  {
    name: "Player",
    links: [
      { href: "/dashboard", label: "My account", icon: "user" },
      { href: "/games", label: "My games", icon: "game" },
      { href: "/teams", label: "My team", icon: "team" },
      { href: "/readiness", label: "Readiness", icon: "checklist" },
      { href: "/notifications", label: "Inbox", icon: "inbox" },
    ],
  },
  {
    name: "Organise",
    links: [
      { href: "/competitions", label: "Manage tournaments", icon: "calendar" },
      { href: "/operations", label: "Match operations", icon: "draw" },
      { href: "/docs", label: "Partner docs", icon: "checklist" },
      { href: "/organiser", label: "Organiser", icon: "organiser" },
    ],
  },
] as const;

export function Navigation() {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <button
        className="nav-toggle"
        aria-expanded={expanded}
        aria-controls="primary-nav"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Close menu" : "Menu"}
      </button>
      <nav id="primary-nav" data-expanded={expanded} aria-label="Primary">
        {groups.map((group) => (
          <div className="nav-group" key={group.name}>
            <span className="nav-group-title">{group.name}</span>
            <ul aria-label={group.name}>
              {group.links.map(({ href, label, icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={() => setExpanded(false)}
                    aria-current={
                      pathname === href || pathname.startsWith(href + "/")
                        ? "page"
                        : undefined
                    }
                  >
                    <Icon name={icon} />{label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
