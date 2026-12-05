import { api } from './client';
import type { AllotmentHistory, Room, RoomReq } from './types';

export const roomsApi = {
  list: () => api.get<Room[]>('/api/rooms'),
  create: (req: RoomReq) => api.post<Room>('/api/manage/rooms', req),
  update: (id: number, req: Partial<RoomReq>) => api.patch<Room>(`/api/manage/rooms/${id}`, req),
  remove: (id: number) => api.del(`/api/manage/rooms/${id}`),
  /** Allots the member to the room, moving them if they already have one. */
  allot: (memberId: number, roomId: number) => api.post<Room>('/api/manage/allotments', { memberId, roomId }),
  vacate: (memberId: number) => api.post<null>('/api/manage/allotments/vacate', { memberId }),
  history: (memberId?: number) => api.get<AllotmentHistory[]>('/api/manage/allotments/history', { memberId }),
};
