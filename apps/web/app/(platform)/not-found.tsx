import Link from "next/link";
import { Icon } from "@/components/icons";
export default function NotFound() {
  return (
    <div className="public-workspace">
      <section className="public-empty">
        <Icon name="arena" size={36} />
        <h1>Page not found.</h1>
        <p>This page is unavailable or has not been published.</p>
        <Link className="button" href="/tournaments">
          Browse tournaments
          <Icon name="arrow" />
        </Link>
      </section>
    </div>
  );
}
