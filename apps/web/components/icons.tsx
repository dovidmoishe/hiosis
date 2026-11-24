import { HugeiconsIcon } from '@hugeicons/react';
import {
  Add01Icon,
  Activity01Icon,
  ArrowUpRight01Icon,
  ChampionIcon,
  Copy01Icon,
  DashboardSquare01Icon,
  FingerPrintIcon,
  Home01Icon,
  Logout01Icon,
  RefreshIcon,
  Remove01Icon,
  UserIcon,
  UserGroupIcon,
} from '@hugeicons/core-free-icons';

const icons = {
  add: Add01Icon,
  activity: Activity01Icon,
  arrow: ArrowUpRight01Icon,
  arena: Home01Icon,
  copy: Copy01Icon,
  logout: Logout01Icon,
  organiser: DashboardSquare01Icon,
  passkey: FingerPrintIcon,
  refresh: RefreshIcon,
  remove: Remove01Icon,
  team: UserGroupIcon,
  tournament: ChampionIcon,
  user: UserIcon,
};

export function Icon({ name, size = 18, className = '' }: { name: keyof typeof icons; size?: number; className?: string }) {
  return <HugeiconsIcon icon={icons[name]} size={size} strokeWidth={1.7} color="currentColor" className={`ui-icon ${className}`} aria-hidden="true" focusable="false"/>;
}

export function DisclosureIcon() {
  return <span className="disclosure-icon" aria-hidden="true"><Icon name="add" className="disclosure-closed"/><Icon name="remove" className="disclosure-open"/></span>;
}
