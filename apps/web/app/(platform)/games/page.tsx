import { PlayerGames } from '@/components/player-games';
import { PageHeading } from '@/components/shell';
export default function Games() { return <><PageHeading title="Your games." description="Choose a title. Build your competitive history."/><div className="account-content"><PlayerGames/></div></>; }
