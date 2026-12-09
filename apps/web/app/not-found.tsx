import Link from "next/link";
import { Shell } from "@/components/shell";
export default function NotFound() {
  return (
    <Shell>
      <section className="empty-state">
        <h1>Page not found.</h1>
        <Link className="button" href="/arena">
          Back to arena
        </Link>
      </section>
    </Shell>
  );
}
