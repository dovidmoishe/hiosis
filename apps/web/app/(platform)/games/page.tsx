import { PlayerGames } from '@/components/player-games';
import { PageHeading } from '@/components/shell';
export default function Games() { return <><PageHeading title="Your games."/><div className="account-content"><PlayerGames/></div></>; }
