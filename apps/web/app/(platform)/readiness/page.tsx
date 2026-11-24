import { PageHeading } from '@/components/shell';
import { PlayerReadiness } from '@/components/readiness';
export default function Readiness() { return <><PageHeading title="Get competition ready." description="See your progress and the requirements still to complete."/><div className="account-content"><PlayerReadiness/></div></>; }
