import Link from 'next/link';
import { Icon } from './icons';
import { Navigation } from './navigation';
import { HiosisBrand } from './brand';

export function Shell({ children }: { children: React.ReactNode }) {
  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar" aria-label="Main navigation">
      <Link className="brand" href="/arena" aria-label="Hiosis arena"><HiosisBrand/></Link>
      <Navigation/>
    </aside>
    <div className="main-column">
      <header className="workspace-bar">
        <form className="workspace-search" action="/tournaments" role="search" aria-label="Tournament directory">
          <button aria-label="Search tournament directory"><Icon name="search" size={18}/></button>
          <input type="search" name="query" aria-label="Search tournament directory" placeholder="Search tournaments and games" maxLength={80}/>
        </form>
        <div className="workspace-actions">
          <Link href="/notifications" aria-label="Open notifications"><Icon name="inbox"/></Link>
          <Link href="/dashboard" aria-label="Open account"><Icon name="user"/></Link>
        </div>
      </header>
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
export function AccessRequired({ area, next = '/dashboard' }: { area: string; next?: string }) {
  return <><PageHeading title={area}/><EmptyState title="Sign in to continue" action={<Link className="button" href={{ pathname: '/sign-in', query: { next } }}>Sign in</Link>}/></>;
}
