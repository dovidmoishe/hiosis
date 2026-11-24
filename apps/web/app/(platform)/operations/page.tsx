import Link from 'next/link';
import { PageHeading } from '@/components/shell';
import { MatchOperations } from '@/components/match-operations';
export default function Operations(){return <><PageHeading title="Match operations." description="Review your draw. Run match day."/><div className="account-content"><div className="button-row"><Link className="button secondary" href="/reviews">Review desk</Link><Link className="button secondary" href="/broadcast">Broadcast desk</Link></div><MatchOperations/></div></>;}
