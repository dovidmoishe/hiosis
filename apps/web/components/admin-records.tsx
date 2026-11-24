import Link from 'next/link';
import { Icon } from './icons';
export function AdminPagination({ path, offset, count }: { path: string; offset: number; count: number }) {
  return <nav className="admin-pagination" aria-label="Record pages"><span>{count ? `Showing ${offset + 1}-${offset + count}` : 'No records'}</span><div>{offset > 0 && <Link href={`${path}?offset=${Math.max(0, offset - 20)}`}>Previous</Link>}{count === 20 && <Link href={`${path}?offset=${offset + 20}`}>Next<Icon name="arrow" size={15}/></Link>}</div></nav>;
}
