import { ApiError } from '../../api/client';
import type { DeviceProblem } from './DeviceState';

/** Maps a DEVICE_PENDING / DEVICE_REJECTED error to the full-page state, or null. */
export function deviceProblemOf(e: unknown): DeviceProblem | null {
  if (!(e instanceof ApiError)) return null;
  if (e.code === 'DEVICE_PENDING') return { kind: 'pending', detail: e.detail };
  if (e.code === 'DEVICE_REJECTED') return { kind: 'rejected', detail: e.detail };
  return null;
}

/** Field errors of a 422 response, or an empty object. */
export function fieldErrorsOf(e: unknown): Record<string, string> {
  return e instanceof ApiError && e.status === 422 ? e.errors : {};
}
