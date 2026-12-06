import { AdminGate, AdminHeading } from "@/components/admin-shell";
import { AdminPagination } from "@/components/admin-records";
import { adminRead, pageOffset } from "@/lib/admin-server";
type Report = {
  id: string;
  team: string;
  author: string;
  body: string;
  createdAt: string;
};
export default async function ChatReports({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const offset = pageOffset((await searchParams).offset);
  const result = await adminRead<{ items: Report[] }>("chat-reports", offset);
  if (!result.ok) return <AdminGate status={result.status} />;
  return (
    <>
      <AdminHeading
        label="Moderation"
        title="Reported team messages"
        description="Messages flagged by team members."
      />
      <section className="admin-panel">
        {result.data.items.length === 0 && <p>No reports on this page.</p>}
        {result.data.items.map((r) => (
          <article key={r.id}>
            <h2>{r.team}</h2>
            <strong>{r.author}</strong>
            <p>{r.body}</p>
            <time dateTime={r.createdAt}>
              Reported {new Date(r.createdAt).toISOString()}
            </time>
          </article>
        ))}
        <AdminPagination
          path="/admin/chat-reports"
          offset={offset}
          count={result.data.items.length}
        />
      </section>
    </>
  );
}
