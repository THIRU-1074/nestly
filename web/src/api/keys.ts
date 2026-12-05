import { api } from './client';
import type { KeyOverview, KeyStatus, MaintenanceTodo, NewMemberKey, NewPgKey, PasswordWrap, RecoveryInfo, WrapReq } from './types';

export const keysApi = {
  me: () => api.get<KeyStatus>('/api/keys/me'),
  /** First key of a member who has none yet. */
  createMine: (key: NewMemberKey) => api.put<KeyStatus>('/api/keys/me', key),
  maintenance: () => api.get<MaintenanceTodo>('/api/keys/maintenance'),
  grant: (req: WrapReq) => api.post<null>('/api/keys/grants', req),
  wrapPii: (req: WrapReq) => api.post<null>('/api/keys/pii-wraps', req),
  overview: () => api.get<KeyOverview>('/api/keys/overview'),
  recovery: () => api.get<RecoveryInfo>('/api/keys/recovery'),
  setRecovery: (recoveryWrap: PasswordWrap) => api.put<null>('/api/keys/recovery', { recoveryWrap }),
  createPgKey: (key: NewPgKey) => api.post<KeyStatus>('/api/keys/pg', key),
};
