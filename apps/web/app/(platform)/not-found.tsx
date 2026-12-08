import Link from "next/link";
export default function NotFound() {
  return (
    <div className="public-workspace">
      <section className="public-empty">
        <h1>Page not found.</h1>
        <p>This page is unavailable or has not been published.</p>
        <Link className="button" href="/tournaments">
          Browse tournaments
        </Link>
      </section>
    </div>
  );
}
