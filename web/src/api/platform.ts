import { api } from './client';
import type { DeviceRequest, PgSummary } from './types';

export const platformApi = {
  pgs: () => api.get<PgSummary[]>('/api/platform/pgs'),
  setPgStatus: (id: number, status: PgSummary['status']) => api.patch<PgSummary>(`/api/platform/pgs/${id}`, { status }),
  deviceRequests: () => api.get<DeviceRequest[]>('/api/platform/device-requests'),
  approveDevice: (id: number) => api.post<DeviceRequest>(`/api/platform/device-requests/${id}/approve`),
  rejectDevice: (id: number) => api.post<DeviceRequest>(`/api/platform/device-requests/${id}/reject`),
};
