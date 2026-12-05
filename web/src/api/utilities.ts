import { api } from './client';
import type { MeterReadingRow, MeterReadingsReq, Utility, UtilityGenerateReq, UtilityGenerateRes } from './types';

export const utilitiesApi = {
  readings: (period: string, signal?: AbortSignal) =>
    api.get<MeterReadingRow[]>('/api/manage/utilities/meter-readings', { period }, signal),
  saveReadings: (req: MeterReadingsReq) => api.put<MeterReadingRow[]>('/api/manage/utilities/meter-readings', req),
  /** dryRun: true previews the charges without writing anything. */
  generate: (utility: Utility, req: UtilityGenerateReq) =>
    api.post<UtilityGenerateRes>(`/api/manage/utilities/${utility}/generate`, req),
};
