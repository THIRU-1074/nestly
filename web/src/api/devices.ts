import { api } from './client';
import type { DeviceRequest } from './types';

export type DeviceRequestStatus = DeviceRequest['status'];

export const devicesApi = {
  list: (status?: DeviceRequestStatus) => api.get<DeviceRequest[]>('/api/manage/device-requests', { status }),
  approve: (id: number) => api.post<DeviceRequest>(`/api/manage/device-requests/${id}/approve`),
  reject: (id: number) => api.post<DeviceRequest>(`/api/manage/device-requests/${id}/reject`),
};
