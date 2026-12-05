// What the signed-in admin may do to a member. Mirrors MemberRoutes.guardEdit on the server,
// which stays the authority: managers cannot change the owner or other managers.
import type { Me, MemberAdmin } from '../../../api/types';

export function canManage(me: Me, m: MemberAdmin): boolean {
  if (me.role === 'PG_OWNER') return true;
  if (me.role === 'PG_MANAGER') {
    if (m.role === 'PG_OWNER') return false;
    if (m.role === 'PG_MANAGER' && m.id !== me.id) return false;
    return true;
  }
  return false;
}

export function isSelf(me: Me, m: MemberAdmin): boolean {
  return me.id === m.id;
}

export function canChangeStatus(me: Me, m: MemberAdmin): boolean {
  return canManage(me, m) && !isSelf(me, m) && m.status !== 'INVITED';
}

export function canReinvite(me: Me, m: MemberAdmin): boolean {
  return canManage(me, m) && !isSelf(me, m);
}

/** An owner's device is managed by the platform admin; resetting your own would end your session. */
export function canResetDevice(me: Me, m: MemberAdmin): boolean {
  return canManage(me, m) && !isSelf(me, m) && m.role !== 'PG_OWNER' && m.status === 'ACTIVE';
}

export function canChangeRole(me: Me, m: MemberAdmin): boolean {
  return me.role === 'PG_OWNER' && m.role !== 'PG_OWNER';
}
