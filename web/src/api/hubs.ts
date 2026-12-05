import { api } from './client';
import type { Hub, HubBooking, HubResource } from './types';

/** The contract's hub path segment is lowercase. */
export function hubPath(hub: Hub): 'workspace' | 'play' {
  return hub === 'WORKSPACE' ? 'workspace' : 'play';
}

export interface ResourceReq {
  name: string;
  kind: string;
  capacity: number;
  description: string;
}

export interface NewBooking {
  resourceId: number;
  date: string;
  start: string;
  end: string;
  note?: string;
}

export const hubsApi = {
  resources: (hub: Hub) => api.get<HubResource[]>(`/api/hubs/${hubPath(hub)}/resources`),
  createResource: (hub: Hub, req: ResourceReq) => api.post<HubResource>(`/api/manage/hubs/${hubPath(hub)}/resources`, req),
  updateResource: (hub: Hub, id: number, req: Partial<ResourceReq & { active: boolean }>) =>
    api.patch<HubResource>(`/api/manage/hubs/${hubPath(hub)}/resources/${id}`, req),
  bookings: (hub: Hub, date: string) => api.get<HubBooking[]>(`/api/hubs/${hubPath(hub)}/bookings`, { date }),
  book: (hub: Hub, req: NewBooking) => api.post<HubBooking>(`/api/hubs/${hubPath(hub)}/bookings`, req),
  cancel: (hub: Hub, id: number) => api.del(`/api/hubs/${hubPath(hub)}/bookings/${id}`),
};
