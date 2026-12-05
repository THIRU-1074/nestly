import { api } from './client';
import type { CreateMemberReq, CreateMemberRes, Me, MemberAdmin, MemberPublic, PasswordWrap } from './types';

export type UpdateMemberReq = Partial<CreateMemberReq & { status: 'ACTIVE' | 'INACTIVE' }>;

export const membersApi = {
  /** Active members of the PG, public fields only (any member). */
  list: () => api.get<MemberPublic[]>('/api/members'),

  // Owner / manager
  listAdmin: () => api.get<MemberAdmin[]>('/api/manage/members'),
  create: (req: CreateMemberReq) => api.post<CreateMemberRes>('/api/manage/members', req),
  update: (id: number, req: UpdateMemberReq) => api.patch<MemberAdmin>(`/api/manage/members/${id}`, req),
  regenerateInvite: (id: number) => api.post<{ inviteCode: string }>(`/api/manage/members/${id}/invite`),
  resetDevice: (id: number) => api.post<null>(`/api/manage/members/${id}/reset-device`),

  // Self
  me: () => api.get<Me>('/api/me'),
  profile: () => api.get<MemberAdmin>('/api/me/profile'),
  updateProfile: (displayName: string) => api.patch<Me>('/api/me/profile', { displayName }),
  /** privateWrap: your key re-wrapped under `next` (crypto/account.rewrapForNewPassword). */
  changePassword: (current: string, next: string, privateWrap?: PasswordWrap) =>
    api.post<null>('/api/me/password', { current, next, privateWrap }),
};
