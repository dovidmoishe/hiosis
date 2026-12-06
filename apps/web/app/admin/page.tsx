import { LocalTournamentSetup } from '@/components/local-tournament-setup';
import Link from 'next/link';
import { AdminGate, AdminHeading } from '@/components/admin-shell';
import { Icon } from '@/components/icons';
import { adminRead, staffAccess } from '@/lib/admin-server';
import type { AdminOverview } from '@/lib/admin-types';

export default async function Admin() {
  const access = await staffAccess();
  if (!access.ok || !access.data.verified) return null;
  const overview = await adminRead<AdminOverview>('overview');
  if (!overview.ok) return <AdminGate status={overview.status}/>;
  return <><AdminHeading label="PLATFORM OVERVIEW" title="Control room." description=""/>
    <section className="admin-metrics" aria-label="Platform totals">{Object.entries(overview.data.counts).map(([label, value]) => <div className="admin-metric" key={label}><span>{label}</span><strong>{value.toLocaleString('en-US')}</strong></div>)}</section>
    <div className="admin-workspace-grid"><section className="admin-panel admin-operations-panel"><h2>Competition desk.</h2>{process.env.LOCAL_TOURNAMENT_SETUP === '1' && access.data.capabilities.includes('staff:manage') ? <LocalTournamentSetup/> : <div className="admin-workspace-links"><Link href="/competitions">Manage tournaments</Link><Link href="/operations">Draws and match operations</Link><Link href="/results">Audit match results</Link></div>}</section>
    <section className="admin-panel"><h2>Staff tools</h2><div className="admin-workspace-links">{access.data.capabilities.includes('staff:read') && <Link href="/admin/staff"><Icon name="team"/><span>Review staff access</span></Link>}{access.data.capabilities.includes('audit:read') && <Link href="/admin/activity"><Icon name="activity"/><span>View activity</span></Link>}<Link href="/dashboard"><Icon name="passkey"/><span>Account security</span></Link></div></section></div>
  </>;
}
