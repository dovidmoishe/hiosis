import Link from 'next/link';
import { Navigation } from './navigation';
import { HiosisBrand } from './brand';

export function Shell({ children }: { children: React.ReactNode }) {
  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar" aria-label="Main navigation">
      <Link className="brand" href="/" aria-label="Hiosis home"><HiosisBrand/></Link>
      <Navigation/>
    </aside>
    <div className="main-column">
      <main id="main" tabIndex={-1}>{children}</main>
    </div>
  </div>;
}
export function PageHeading({ eyebrow, title, description }: { eyebrow?: string; title: string; description?: string }) {
  return <div className="page-heading">{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</div>;
}
export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return <div className="empty-state"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}
export function AccessRequired({ area }: { area: string }) {
  return <><PageHeading title={area}/><EmptyState title="Sign in to continue" action={<Link className="button" href="/sign-in">Sign in</Link>}/></>;
}
