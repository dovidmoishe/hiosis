import Link from "next/link";
import { GovernanceConsole } from "@/components/governance-console";
import { PageHeading } from "@/components/shell";
export default function Organiser() {
  return (
    <>
      <PageHeading title="Organiser workspace." />
      <div className="account-content">
        <Link className="button secondary" href="/organiser/profiles">
          Handle reviews
        </Link>
        <Link className="button secondary" href="/organiser/eligibility">
          Readiness & rosters
        </Link>
        <Link className="button secondary" href="/results">
          Result desk
        </Link>
        <Link className="button secondary" href="/reviews">
          Review desk
        </Link>
        <Link className="button secondary" href="/records">
          Achievement desk
        </Link>
        <GovernanceConsole />
      </div>
    </>
  );
}
