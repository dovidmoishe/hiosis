import Link from 'next/link';
import { EmptyState } from '@/components/shell';
export default function NotFound() { return <EmptyState title="Page not found." action={<Link className="button" href="/">Back to arena</Link>}/>; }
