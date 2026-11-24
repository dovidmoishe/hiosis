import Link from 'next/link';
import { Icon } from '@/components/icons';
export default function AdminNotFound() {
  return <section className="admin-gate"><h1>Page not found.</h1><p>This staff page is unavailable.</p><Link className="button" href="/admin">Back to control room<Icon name="arrow"/></Link></section>;
}
