// Crypto failures in words a resident understands. WebCrypto throws bare DOMExceptions
// ("OperationError") that mean nothing to a user; every crypto path turns them into a KeyError.
import { ApiError } from '../api/client';

export type KeyProblem =
  | 'locked' // this browser does not hold the member key (enter your password)
  | 'no-access' // an admin without the PG key yet (waiting for a grant)
  | 'no-pg-key' // the PG has no encryption key (created before encryption)
  | 'not-for-you' // nothing here is wrapped to a key you hold
  | 'peer-no-key' // the other person has not set up encryption yet
  | 'wrong-password'
  | 'wrong-code'
  | 'unsupported'
  | 'failed';

const MESSAGES: Record<KeyProblem, string> = {
  locked: 'Your encrypted data is locked on this device. Enter your password to unlock it.',
  'no-access': 'Waiting for an owner or manager to open Nestly to finish setting up your access.',
  'no-pg-key': 'Your PG has not set up encryption yet. The owner can do it in Settings, Security.',
  'not-for-you': 'This was encrypted for someone else, or for an older key of yours.',
  'peer-no-key': 'They have not set up encryption yet. Ask them to sign in to Nestly once.',
  'wrong-password': 'That password did not unlock your data. Check it and try again.',
  'wrong-code': 'That recovery code did not match. Check each group of four and try again.',
  unsupported: 'This browser cannot encrypt. Open Nestly over HTTPS in a current browser.',
  failed: 'Something went wrong while encrypting or decrypting. Try again.',
};

export class KeyError extends Error {
  readonly problem: KeyProblem;

  constructor(problem: KeyProblem, message = MESSAGES[problem]) {
    super(message);
    this.name = 'KeyError';
    this.problem = problem;
  }
}

/** Keeps API errors and KeyErrors as they are; anything else (DOMException etc.) becomes `fallback`. */
export function asKeyError(e: unknown, fallback: KeyProblem = 'failed'): Error {
  if (e instanceof KeyError || e instanceof ApiError) return e;
  if (e instanceof DOMException && e.name === 'AbortError') return e;
  if (!globalThis.crypto?.subtle) return new KeyError('unsupported');
  return new KeyError(fallback);
}

/** Runs a crypto step and maps raw failures to a friendly KeyError. */
export async function guard<T>(fn: () => Promise<T>, fallback: KeyProblem = 'failed'): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw asKeyError(e, fallback);
  }
}
