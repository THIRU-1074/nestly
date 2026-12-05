import { openFile, sealFile } from '../crypto/files';
import { api } from './client';
import type { FileRef, SealedFile } from './types';

export const filesApi = {
  /**
   * Encrypts one file in the browser (JPEG/PNG/WebP/PDF, at most 1 MB; checked here from its magic
   * bytes) and uploads the ciphertext ("file") with its key envelope ("envelope").
   */
  upload: async (file: Blob, name = 'upload') => {
    const sealed = await sealFile(file, name);
    const form = new FormData();
    form.append('file', sealed.ciphertext, 'sealed.bin');
    form.append('envelope', JSON.stringify(sealed.envelope));
    return api.request<FileRef>('/api/files', { method: 'POST', form });
  },
  /** Downloads the ciphertext and decrypts it to a Blob of the original type. */
  fetch: async (id: number, signal?: AbortSignal) => openFile(await api.get<SealedFile>(`/api/files/${id}`, undefined, signal)),
};
