import { api } from './client';
import type { Complaint, ComplaintCategory, ComplaintComment, ComplaintDetail, ComplaintStatus } from './types';

export interface NewComplaint {
  category: ComplaintCategory;
  title: string;
  description: string;
  priority: Complaint['priority'];
  photoFileId?: number;
}

export const complaintsApi = {
  list: (filter: { status?: ComplaintStatus | ''; category?: ComplaintCategory | '' } = {}) =>
    api.get<Complaint[]>('/api/complaints', filter),
  create: (req: NewComplaint) => api.post<Complaint>('/api/complaints', req),
  get: (id: number) => api.get<ComplaintDetail>(`/api/complaints/${id}`),
  comment: (id: number, body: string) => api.post<ComplaintComment>(`/api/complaints/${id}/comments`, { body }),
  setStatus: (id: number, status: ComplaintStatus, note?: string) =>
    api.post<ComplaintDetail>(`/api/complaints/${id}/status`, { status, note }),
  assign: (id: number, memberId: number) => api.post<Complaint>(`/api/complaints/${id}/assign`, { memberId }),
};
