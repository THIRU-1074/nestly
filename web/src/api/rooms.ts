import { api } from './client';
import type { AllotmentHistory, Room, RoomReq } from './types';

export interface RoomFilter {
  kind?: Room['kind'] | '';
  tag?: string;
}

export const roomsApi = {
  /** Every room, or only those matching `kind` / `tag` (both optional; the server normalises the tag). */
  list: (filter: RoomFilter = {}, signal?: AbortSignal) => api.get<Room[]>('/api/rooms', { kind: filter.kind, tag: filter.tag }, signal),
  create: (req: RoomReq) => api.post<Room>('/api/manage/rooms', req),
  update: (id: number, req: Partial<RoomReq>) => api.patch<Room>(`/api/manage/rooms/${id}`, req),
  remove: (id: number) => api.del(`/api/manage/rooms/${id}`),
  /** Allots the member to the room, moving them if they already have one. */
  allot: (memberId: number, roomId: number) => api.post<Room>('/api/manage/allotments', { memberId, roomId }),
  vacate: (memberId: number) => api.post<null>('/api/manage/allotments/vacate', { memberId }),
  history: (memberId?: number) => api.get<AllotmentHistory[]>('/api/manage/allotments/history', { memberId }),
};
