import Link from "next/link";
import { GovernanceConsole } from "@/components/governance-console";
import { PageHeading } from "@/components/shell";
export default function Organiser() {
  return (
    <>
      <PageHeading title="Organiser workspace." />
      <div className="account-content">
        <nav className="desk-links" aria-label="Organiser tools">
        <Link href="/operations">Match operations</Link>
        <Link href="/organiser/profiles">
          Handle reviews
        </Link>
        <Link href="/organiser/eligibility">
          Readiness & rosters
        </Link>
        <Link href="/results">
          Result desk
        </Link>
        <Link href="/reviews">
          Review desk
        </Link>
        <Link href="/records">
          Achievement desk
        </Link>
        </nav>
        <GovernanceConsole />
      </div>
    </>
  );
}
