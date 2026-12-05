import { api } from './client';
import type { AuditEntry, Dashboard } from './types';

export const dashboardApi = {
  get: () => api.get<Dashboard>('/api/dashboard'),
};

export const auditApi = {
  list: (limit = 100) => api.get<AuditEntry[]>('/api/manage/audit', { limit }),
};
