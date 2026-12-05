import { api } from './client';
import type { InventoryCategory, InventoryItem, InventoryItemReq, InventoryMove, InventoryMoveReq, InventoryMoveRes, InventorySummary } from './types';

export const inventoryApi = {
  items: (filter: { category?: InventoryCategory; low?: boolean } = {}, signal?: AbortSignal) =>
    api.get<InventoryItem[]>('/api/inventory/items', { category: filter.category, low: filter.low ? true : undefined }, signal),
  create: (req: InventoryItemReq) => api.post<InventoryItem>('/api/inventory/items', req),
  update: (id: number, req: Partial<Omit<InventoryItemReq, 'quantity'>>) => api.patch<InventoryItem>(`/api/inventory/items/${id}`, req),
  move: (id: number, req: InventoryMoveReq) => api.post<InventoryMoveRes>(`/api/inventory/items/${id}/moves`, req),
  moves: (id: number, limit = 50, signal?: AbortSignal) => api.get<InventoryMove[]>(`/api/inventory/items/${id}/moves`, { limit }, signal),
  summary: (signal?: AbortSignal) => api.get<InventorySummary>('/api/inventory/summary', undefined, signal),
};
