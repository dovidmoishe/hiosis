import Link from "next/link";
import { GovernanceConsole } from "@/components/governance-console";
import { PageHeading } from "@/components/shell";
export default function Organiser() {
  return (
    <>
      <PageHeading title="Organiser workspace." />
      <div className="account-content">
        <nav className="organiser-tools" aria-label="Organiser tools">
          <section>
            <h2>Event setup</h2>
            <Link href="/competitions">Tournaments &amp; admissions</Link>
            <Link href="/organiser/profiles">Handle reviews</Link>
            <Link href="/organiser/eligibility">Readiness &amp; rosters</Link>
          </section>
          <section>
            <h2>Match day</h2>
            <Link href="/operations">Match operations</Link>
            <Link href="/broadcast">Broadcast studio</Link>
          </section>
          <section>
            <h2>After the match</h2>
            <Link href="/results">Result desk</Link>
            <Link href="/reviews">Review desk</Link>
            <Link href="/records">Achievement desk</Link>
          </section>
        </nav>
        <GovernanceConsole />
      </div>
    </>
  );
}
