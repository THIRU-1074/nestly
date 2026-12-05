import { api } from './client';
import type { DueStatus, MyRent, PaymentStatus, RentDue, RentPayment } from './types';

export interface NewPayment {
  dueId: number;
  amount: number;
  method: RentPayment['method'];
  utr: string;
  paidOn: string;
  proofFileId: number;
}

export interface ExtraCharge {
  memberId: number;
  period: string;
  amount: number;
  note: string;
}

export const rentApi = {
  mine: () => api.get<MyRent>('/api/rent/me'),
  submitPayment: (req: NewPayment) => api.post<RentPayment>('/api/rent/payments', req),

  // Owner / manager
  payments: (status?: PaymentStatus) => api.get<RentPayment[]>('/api/manage/rent/payments', { status }),
  approve: (id: number) => api.post<RentPayment>(`/api/manage/rent/payments/${id}/approve`),
  reject: (id: number, reason: string) => api.post<RentPayment>(`/api/manage/rent/payments/${id}/reject`, { reason }),
  dues: (filter: { period?: string; status?: DueStatus | '' } = {}) => api.get<RentDue[]>('/api/manage/rent/dues', filter),
  generate: (period: string) => api.post<{ created: number }>('/api/manage/rent/generate', { period }),
  addCharge: (req: ExtraCharge) => api.post<RentDue>('/api/manage/rent/dues', req),
};
