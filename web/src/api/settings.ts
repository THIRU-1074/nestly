import { api } from './client';
import type { PgSettings } from './types';

export const settingsApi = {
  get: () => api.get<PgSettings>('/api/pg/settings'),
  save: (settings: PgSettings) => api.put<PgSettings>('/api/pg/settings', settings),
};
