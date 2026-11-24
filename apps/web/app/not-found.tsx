import Link from 'next/link';
import { EmptyState, Shell } from '@/components/shell';
export default function NotFound() { return <Shell><EmptyState title="Page not found." action={<Link className="button" href="/">Back to arena</Link>}/></Shell>; }
