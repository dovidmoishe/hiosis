import { StaffManager, RevokeGrant } from '@/components/staff-manager';
import { AdminGate, AdminHeading } from '@/components/admin-shell';
import { AdminPagination } from '@/components/admin-records';
import { adminRead, pageOffset, staffAccess } from '@/lib/admin-server';
import type { AdminPage, StaffGrant } from '@/lib/admin-types';
export default async function StaffPage({ searchParams }: { searchParams: Promise<{ offset?: string | string[] }> }) {
  const access = await staffAccess();
  if (!access.ok || !access.data.verified) return null;
  const offset = pageOffset((await searchParams).offset);
  const result = await adminRead<AdminPage<StaffGrant>>('staff', offset);
  if (!result.ok) return <AdminGate status={result.status}/>;
  return <><AdminHeading label="PLATFORM ACCESS" title="Staff access." description="Current grants and the resources they apply to."/><section className="admin-panel admin-record-panel"><div className="admin-panel-heading"><h2>Active permissions</h2><span className="admin-planned">{access.data.capabilities.includes('staff:manage') ? 'Manage access' : 'Read only'}</span></div>
    {!result.data.items.length ? <p className="admin-no-records">No active grants on this page.</p> : <div className="admin-table-wrap" tabIndex={0} role="region" aria-label="Staff permission records"><table className="admin-table grants-table"><thead><tr><th scope="col">Staff member</th><th scope="col">Permission</th><th scope="col">Scope</th>{access.data.capabilities.includes('staff:manage') && <th scope="col">Actions</th>}</tr></thead><tbody>{result.data.items.map(grant => <tr key={grant.id}><td data-label="Staff member"><strong>{grant.displayName}</strong><code>{grant.userId}</code></td><td data-label="Permission"><span className="admin-capability">{grant.capability}</span></td><td data-label="Scope">{grant.platformScope ? 'Platform' : grant.teamId ? 'Team' : grant.tournamentId ? 'Tournament' : 'Organisation'}{!grant.platformScope && <code>{grant.teamId ?? grant.tournamentId ?? grant.organisationId}</code>}</td>{access.data.capabilities.includes('staff:manage') && <td data-label="Actions"><RevokeGrant id={grant.id}/></td>}</tr>)}</tbody></table></div>}
    <AdminPagination path="/admin/staff" offset={offset} count={result.data.items.length}/></section>{access.data.capabilities.includes('staff:manage') && <StaffManager/>}</>;
}
