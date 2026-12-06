import Link from "next/link";
import { AdminGate, AdminHeading } from '@/components/admin-shell';
import { AdminPagination } from '@/components/admin-records';
import { adminRead, pageOffset, staffAccess } from '@/lib/admin-server';
import type { AdminPage, StaffActivity } from '@/lib/admin-types';
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ offset?: string | string[] }> }) {
  const access = await staffAccess();
  if (!access.ok || !access.data.verified) return null;
  const offset = pageOffset((await searchParams).offset);
  const result = await adminRead<AdminPage<StaffActivity>>('activity', offset);
  if (!result.ok) return <AdminGate status={result.status}/>;
  return <><AdminHeading label="AUDIT HISTORY" title="Activity." description="Recent recorded platform actions."/><Link href="/admin/chat-reports">Review reported team messages</Link><section className="admin-panel admin-record-panel"><div className="admin-panel-heading"><h2>Latest events</h2><span className="admin-planned">UTC</span></div>
    {!result.data.items.length ? <p className="admin-no-records">No activity on this page.</p> : <ul className="admin-activity-list">{result.data.items.map(event => <li key={event.id}><span className="admin-activity-dot"/><div><strong>{event.action.replaceAll('.', ' / ').replaceAll('_', ' ')}</strong>{event.actorName && <p>{event.actorName}</p>}{event.reason && <p>{event.reason}</p>}<span>{event.resourceType}<code>{event.resourceId}</code></span></div><time dateTime={event.createdAt}>{new Date(event.createdAt).toISOString().replace('T', ' ').slice(0, 16)}</time></li>)}</ul>}
    <AdminPagination path="/admin/activity" offset={offset} count={result.data.items.length}/></section></>;
}
