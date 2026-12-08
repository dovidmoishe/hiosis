import Link from "next/link";
import { cookies } from "next/headers";
import { PageHeading } from "./shell";

export async function MemberWorkspace({
  title,
  path,
  children,
}: {
  title: string;
  path: string;
  children: React.ReactNode;
}) {
  const session = (await cookies()).has("immortalz_session");
  return (
    <>
      <PageHeading title={title} />
      <div className="account-content">
        {session ? (
          children
        ) : (
          <section className="member-prompt">
            <h2>Sign in to continue</h2>
            <Link
              className="button"
              href={{ pathname: "/sign-in", query: { next: path } }}
            >
              Sign in
            </Link>
          </section>
        )}
      </div>
    </>
  );
}
