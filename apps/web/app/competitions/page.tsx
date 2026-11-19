import { EmptyState, PageHeading } from '@/components/shell';
export const metadata = { title: 'Competitions' };
export default function Competitions() { return <><PageHeading title="Tournaments."/><EmptyState title="No tournaments yet.">Check back for upcoming events.</EmptyState></>; }
