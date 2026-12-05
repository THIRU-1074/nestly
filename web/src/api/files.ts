import { api } from './client';
import type { FileRef } from './types';

export const filesApi = {
  /** Uploads one file (JPEG/PNG/WebP/PDF, at most 1 MB) in the multipart field "file". */
  upload: (file: Blob, name = 'upload') => {
    const form = new FormData();
    form.append('file', file, name);
    return api.request<FileRef>('/api/files', { method: 'POST', form });
  },
  /** The file's bytes, fetched with the auth header. */
  fetch: (id: number, signal?: AbortSignal) => api.blob(`/api/files/${id}`, signal),
};
