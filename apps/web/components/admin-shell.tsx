import Link from 'next/link';
import { HiosisBrand } from './brand';
import { Icon } from './icons';
import { AdminNavigation, AdminSessionBoundary, VerifyStaff } from './admin-controls';
import type { StaffAccess } from '@/lib/admin-types';

export function AdminShell({ access, children }: { access?: StaffAccess; children: React.ReactNode }) {
  return <div className="admin-shell"><a className="skip-link" href="#admin-main">Skip to content</a>
    <aside className="admin-sidebar"><Link className="brand" href="/admin" aria-label="Hiosis administration"><HiosisBrand/></Link><span className="admin-workspace-label">CONTROL ROOM</span><AdminNavigation capabilities={access?.capabilities ?? ['admin:access']}/>
      <div className="admin-sidebar-footer"><Link href="/dashboard"><Icon name="user"/>Your account</Link><Link href="/"><Icon name="arrow"/>Back to arena</Link></div></aside>
    <div className="admin-column"><header className="admin-topbar"><div><span className="admin-section-label">HIOSIS / ADMINISTRATION</span><span className="admin-staff-name">{access?.user.displayName ?? 'Staff workspace'}</span></div><span className="admin-access-badge"><Icon name="passkey" size={15}/>{access?.verified ? 'Verified session' : 'Restricted access'}</span></header>
      <main id="admin-main" tabIndex={-1}>{access?.verified && access.verifiedUntil ? <AdminSessionBoundary until={access.verifiedUntil}>{children}</AdminSessionBoundary> : children}</main><footer className="admin-footer">HIOSIS CONTROL ROOM<span>BY IMMORTALZ GAMING</span></footer></div>
  </div>;
}
export function AdminGate({ status }: { status: number }) {
  return <section className="admin-gate"><span className="admin-gate-icon"><Icon name="passkey" size={28}/></span><span className="eyebrow">STAFF WORKSPACE</span><h1>{status === 401 ? 'Staff sign-in.' : status === 403 ? 'Staff access required.' : 'Connection interrupted.'}</h1><p>{status === 401 ? 'Sign in with your Hiosis account to continue.' : status === 403 ? 'Your account does not have access to these staff tools.' : 'Staff services are unavailable. Try again shortly.'}</p><Link className="button" href={status === 401 ? '/sign-in' : status === 403 ? '/dashboard' : '/admin'}>{status === 401 ? 'Sign in' : status === 403 ? 'Your account' : 'Try again'}<Icon name="arrow"/></Link></section>;
}
export function StaffPasskeyGate() {
  return <section className="admin-gate"><span className="admin-gate-icon"><Icon name="passkey" size={28}/></span><span className="eyebrow">IDENTITY CHECK</span><h1>Verify staff access.</h1><p>Confirm your passkey to open the control room.</p><VerifyStaff/><Link className="admin-account-link" href="/dashboard">Manage your passkeys<Icon name="arrow" size={15}/></Link></section>;
}
export function AdminHeading({ label, title, description }: { label: string; title: string; description: string }) {
  return <div className="admin-page-heading"><span className="eyebrow">{label}</span><h1>{title}</h1><p>{description}</p></div>;
}
