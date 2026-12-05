"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const groups = [
  {
    name: "Explore",
    links: [
      { href: "/", label: "Arena" },
      { href: "/tournaments", label: "Tournaments" },
    ],
  },
  {
    name: "Player",
    links: [
      { href: "/dashboard", label: "My account" },
      { href: "/games", label: "My games" },
      { href: "/teams", label: "My team" },
      { href: "/readiness", label: "Readiness" },
      { href: "/notifications", label: "Inbox" },
    ],
  },
  {
    name: "Tournament management",
    links: [
      { href: "/operations", label: "Match operations" },
      { href: "/organiser", label: "Organiser" },
    ],
  },
];

export function Navigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Primary">
      {groups.map((group) => (
        <ul key={group.name} aria-label={group.name}>
          {group.links.map(({ href, label }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={pathname === href || pathname.startsWith(href + "/") ? "page" : undefined}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );
}
