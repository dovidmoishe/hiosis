"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./icons";

const items = [
  { href: "/", label: "Arena", icon: "arena" },
  { href: "/tournaments", label: "Tournaments", icon: "tournament" },
  { href: "/dashboard", label: "My account", icon: "user" },
  { href: "/games", label: "My games", icon: "arena" },
  { href: "/teams", label: "My team", icon: "team" },
  { href: "/readiness", label: "Readiness", icon: "activity" },
  { href: "/notifications", label: "Inbox", icon: "activity" },
  { href: "/organiser", label: "Organiser", icon: "organiser" },
] as const;

export function Navigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Primary">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={pathname === item.href ? "page" : undefined}
        >
          <Icon name={item.icon} />
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}

export function AccountShortcut() {
  const pathname = usePathname();
  if (["/sign-in", "/sign-up", "/recover", "/dashboard"].includes(pathname))
    return null;
  return (
    <Link href="/dashboard" className="button small">
      Account <Icon name="arrow" />
    </Link>
  );
}
