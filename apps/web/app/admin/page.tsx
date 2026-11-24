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
  return <><AdminHeading label="PLATFORM OVERVIEW" title="Control room." description="Your competitive operations, in one place."/>
    <section className="admin-metrics" aria-label="Platform totals">{Object.entries(overview.data.counts).map(([label, value]) => <div className="admin-metric" key={label}><span>{label}</span><strong>{value.toLocaleString('en-US')}</strong><span className="admin-metric-caption">Platform records</span></div>)}</section>
    <div className="admin-workspace-grid"><section className="admin-panel admin-operations-panel"><span className="eyebrow">OPERATIONS</span><h2>Competition desk.</h2><p>Match and tournament controls are coming soon.</p><div className="admin-operation-row"><Icon name="tournament"/><span>Tournament operations</span><span className="admin-planned">Planned</span></div><div className="admin-operation-row"><Icon name="activity"/><span>Match control</span><span className="admin-planned">Planned</span></div></section>
    <section className="admin-panel"><span className="eyebrow">YOUR WORKSPACE</span><h2>Keep control.</h2><div className="admin-workspace-links">{access.data.capabilities.includes('staff:read') && <Link href="/admin/staff"><Icon name="team"/><span>Review staff access</span><Icon name="arrow"/></Link>}{access.data.capabilities.includes('audit:read') && <Link href="/admin/activity"><Icon name="activity"/><span>View activity</span><Icon name="arrow"/></Link>}<Link href="/dashboard"><Icon name="passkey"/><span>Account security</span><Icon name="arrow"/></Link></div></section></div>
  </>;
}
