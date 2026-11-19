import { Icon } from '@/components/icons';
import Link from 'next/link';
import { AccountShortcut, Navigation } from './navigation';
import { HiosisBrand } from './brand';

export function Shell({ children }: { children: React.ReactNode }) {
  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar" aria-label="Main navigation">
      <Link className="brand" href="/" aria-label="Hiosis home"><HiosisBrand/></Link>
      <Navigation/>
      <Link className="staff-link" href="/admin">Staff access <Icon name="arrow"/></Link>
    </aside>
    <div className="main-column">
      <header className="topbar"><span className="topbar-label">SAME GAMES. <strong>BIGGER POSSIBILITIES.</strong></span><AccountShortcut/></header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="footer"><span>HIOSIS <span className="footer-parent">/ A PRODUCT BY IMMORTALZ GAMING</span></span><Link href="/competitions">Tournaments <Icon name="arrow" size={14}/></Link></footer>
    </div>
  </div>;
}
export function PageHeading({ eyebrow, title, description }: { eyebrow?: string; title: string; description?: string }) {
  return <div className="page-heading">{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</div>;
}
export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name="tournament" size={28}/></span><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}
export function AccessRequired({ area }: { area: string }) {
  return <><PageHeading title={area}/><EmptyState title="Sign in to continue" action={<Link className="button" href="/sign-in">Sign in <Icon name="arrow"/></Link>}/></>;
}
