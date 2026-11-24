import Link from 'next/link';
import { PageHeading } from '@/components/shell';
import { CompetitionWorkspace } from '@/components/competition-workspace';
export const metadata={title:'Tournaments'};
export default function Competitions(){return <><PageHeading title="Tournaments." description="Create your event. Build your competitive story."/><div className="account-content"><Link href="/operations">Draws and match operations</Link><CompetitionWorkspace/></div></>;}
