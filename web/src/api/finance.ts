import { api } from './client';
import type { Bill, BillMonthRow, BillReq, Expense, ExpenseCategory, ExpenseReq, FinanceSummary, RecordBillReq } from './types';

export interface ExpenseFilter {
  from?: string;
  to?: string;
  category?: ExpenseCategory | '';
  status?: Expense['status'] | '';
}

export const billsApi = {
  list: () => api.get<Bill[]>('/api/manage/bills'),
  create: (req: BillReq) => api.post<Bill>('/api/manage/bills', req),
  update: (id: number, req: Partial<BillReq>) => api.patch<Bill>(`/api/manage/bills/${id}`, req),
  month: (period: string, signal?: AbortSignal) => api.get<BillMonthRow[]>('/api/manage/bills/month', { period }, signal),
  record: (id: number, req: RecordBillReq) => api.post<Expense>(`/api/manage/bills/${id}/record`, req),
};

export const expensesApi = {
  list: (filter: ExpenseFilter = {}, signal?: AbortSignal) =>
    api.get<Expense[]>('/api/manage/expenses', { from: filter.from, to: filter.to, category: filter.category, status: filter.status }, signal),
  create: (req: ExpenseReq) => api.post<Expense>('/api/manage/expenses', req),
  update: (id: number, req: Partial<ExpenseReq>) => api.patch<Expense>(`/api/manage/expenses/${id}`, req),
  remove: (id: number) => api.del(`/api/manage/expenses/${id}`),
};

export const financeApi = {
  summary: (from: string, to: string, signal?: AbortSignal) => api.get<FinanceSummary>('/api/manage/finance/summary', { from, to }, signal),
};
