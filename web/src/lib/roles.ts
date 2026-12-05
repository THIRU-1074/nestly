import type { Role } from '../api/types';

/** "Admin" in the UI = PG owner or manager. */
export function isAdmin(role: Role | undefined): boolean {
  return role === 'PG_OWNER' || role === 'PG_MANAGER';
}

/** Owner, manager or kitchen staff: may see headcounts, edit the menu and run polls. */
export function isKitchenOrAdmin(role: Role | undefined): boolean {
  return isAdmin(role) || role === 'KITCHEN_STAFF';
}

/** Roles that use the resident features (meals, rent, hubs, ...). Admins get everything. */
export function usesResidentFeatures(role: Role | undefined): boolean {
  return role === 'RESIDENT' || isAdmin(role);
}

export const ROLE_LABEL: Record<Role, string> = {
  PLATFORM_ADMIN: 'Platform admin',
  PG_OWNER: 'Owner',
  PG_MANAGER: 'Manager',
  KITCHEN_STAFF: 'Kitchen',
  RESIDENT: 'Resident',
};
