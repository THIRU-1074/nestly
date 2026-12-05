// Which screens each role can reach. The server is the authority; this only hides what a role
// cannot do so nobody taps into a 403.
import type { ReactNode } from 'react';
import type { Role } from './api/types';
import {
  IconBed,
  IconBolt,
  IconBox,
  IconReceipt,
  IconBuilding,
  IconChat,
  IconHome,
  IconLaptop,
  IconList,
  IconLock,
  IconMeals,
  IconMenuBook,
  IconPhone,
  IconPlay,
  IconPot,
  IconRent,
  IconSettings,
  IconUser,
  IconUsers,
  IconWrench,
} from './components/Icons';
import { isAdmin } from './lib/roles';

export type BadgeKey = 'devices' | 'chat';

export interface NavItem {
  to: string;
  label: string;
  /** Shorter label for the phone tab bar. */
  short?: string;
  icon: ReactNode;
  section: 'main' | 'manage' | 'platform';
  badge?: BadgeKey;
}

const RESIDENT_ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: <IconHome />, section: 'main' },
  { to: '/meals', label: 'Meals', icon: <IconMeals />, section: 'main' },
  { to: '/rent', label: 'Rent', icon: <IconRent />, section: 'main' },
  { to: '/complaints', label: 'Complaints', icon: <IconWrench />, section: 'main' },
  { to: '/menu', label: 'Menu', icon: <IconMenuBook />, section: 'main' },
  { to: '/workspace', label: 'Workspace', icon: <IconLaptop />, section: 'main' },
  { to: '/play', label: 'Play area', icon: <IconPlay />, section: 'main' },
  { to: '/chat', label: 'Chat', icon: <IconChat />, section: 'main', badge: 'chat' },
  { to: '/profile', label: 'Profile', icon: <IconUser />, section: 'main' },
];

const MANAGE_ITEMS: NavItem[] = [
  { to: '/manage/members', label: 'Members', icon: <IconUsers />, section: 'manage' },
  { to: '/manage/devices', label: 'Device approvals', short: 'Devices', icon: <IconPhone />, section: 'manage', badge: 'devices' },
  { to: '/manage/rooms', label: 'Rooms', icon: <IconBed />, section: 'manage' },
  { to: '/manage/rent', label: 'Rent desk', icon: <IconRent />, section: 'manage' },
  { to: '/manage/complaints', label: 'Complaints board', icon: <IconWrench />, section: 'manage' },
  { to: '/manage/utilities', label: 'Utilities', icon: <IconBolt />, section: 'manage' },
  { to: '/manage/expenses', label: 'Expenses', icon: <IconReceipt />, section: 'manage' },
  { to: '/kitchen', label: 'Kitchen', icon: <IconPot />, section: 'manage' },
  { to: '/inventory', label: 'Inventory', icon: <IconBox />, section: 'manage' },
  { to: '/manage/hubs', label: 'Hubs', icon: <IconPlay />, section: 'manage' },
  { to: '/manage/settings', label: 'PG settings', icon: <IconSettings />, section: 'manage' },
  { to: '/manage/security', label: 'Security', icon: <IconLock />, section: 'manage' },
  { to: '/manage/audit', label: 'Audit log', icon: <IconList />, section: 'manage' },
];

const KITCHEN_ITEMS: NavItem[] = [
  { to: '/kitchen', label: 'Kitchen', icon: <IconPot />, section: 'main' },
  { to: '/inventory', label: 'Inventory', short: 'Stock', icon: <IconBox />, section: 'main' },
  { to: '/menu', label: 'Menu', icon: <IconMenuBook />, section: 'main' },
  { to: '/chat', label: 'Chat', icon: <IconChat />, section: 'main', badge: 'chat' },
  { to: '/profile', label: 'Profile', icon: <IconUser />, section: 'main' },
];

const PLATFORM_ITEMS: NavItem[] = [
  { to: '/platform', label: 'PGs', icon: <IconBuilding />, section: 'platform' },
  { to: '/platform/devices', label: 'Owner devices', icon: <IconPhone />, section: 'platform' },
];

export function navFor(role: Role): NavItem[] {
  if (role === 'PLATFORM_ADMIN') return PLATFORM_ITEMS;
  if (role === 'KITCHEN_STAFF') return KITCHEN_ITEMS;
  // Admins get the resident screens except Meals: meal opt-in/out is resident-only on the server.
  if (isAdmin(role)) return [...RESIDENT_ITEMS.filter((i) => i.to !== '/meals'), ...MANAGE_ITEMS];
  return RESIDENT_ITEMS;
}

/** The bottom tab bar on phones: at most four items plus "More". */
export function tabsFor(role: Role): NavItem[] {
  const pick = (paths: string[]) =>
    paths
      .map((p) => navFor(role).find((i) => i.to === p))
      .filter((i): i is NavItem => i !== undefined);
  if (role === 'PLATFORM_ADMIN') return PLATFORM_ITEMS;
  if (role === 'KITCHEN_STAFF') return pick(['/kitchen', '/inventory', '/menu', '/chat']);
  if (isAdmin(role)) return pick(['/', '/manage/members', '/manage/devices', '/chat']);
  return pick(['/', '/meals', '/rent', '/chat']);
}

/** The landing route for a role. */
export function homeFor(role: Role): string {
  if (role === 'PLATFORM_ADMIN') return '/platform';
  if (role === 'KITCHEN_STAFF') return '/kitchen';
  return '/';
}
