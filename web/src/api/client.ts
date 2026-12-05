// HTTP client for the Nestly API (contract in ./types.ts).
//
// - The access token lives only in memory. The refresh token is the HttpOnly `nestly_rt` cookie
//   (Path=/api/auth), so on boot and on any 401 the client calls POST /api/auth/refresh once,
//   shares that single call between every concurrent caller, and retries the original request.
//   The refresh token rotates, so two parallel refreshes would race; sharing one promise avoids it
//   within a tab, and a Web Lock ('nestly-refresh') serialises refreshes across tabs.
// - /api/auth is behind Jolt's Csrf.protect(): the browser's Sec-Fetch-Site / Origin headers are
//   the proof for same-origin fetches, and if a `csrf` cookie exists its value is echoed in
//   X-CSRF-Token as well.
// - Failures become ApiError carrying the problem+json body (status, code, detail, errors).
import type { AuthRes, ErrorCode, Me, Problem } from './types';

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Sent as-is (multipart uploads); no JSON Content-Type is set. */
  form?: FormData;
  query?: Query;
  signal?: AbortSignal;
  /** Internal: whether a 401 may trigger a refresh and one retry. */
  retry?: boolean;
}

/** The server answered with a JSON problem (or the network failed: status 0). */
export interface ProblemBody extends Partial<Problem> {
  requestId?: string;
}

const FRIENDLY: Partial<Record<ErrorCode, string>> = {
  DEVICE_PENDING: 'This device is waiting for approval.',
  DEVICE_REJECTED: 'This device was rejected.',
  BAD_CREDENTIALS: 'Wrong login ID or password.',
  ACCOUNT_INACTIVE: 'This account is not active.',
  PG_SUSPENDED: 'This PG is suspended on Nestly.',
  INVALID_INVITE: 'This invite code is not valid.',
  MEAL_LOCKED: 'That meal is locked: its cut-off time has passed.',
  SLOT_TAKEN: 'Someone already booked that slot. Pick another time.',
  DUPLICATE_UTR: 'A payment with this UTR was already submitted.',
  ALREADY_VOTED: 'You have already voted in this poll.',
  POLL_CLOSED: 'This poll is closed.',
  INVALID_STATE: 'That change is not allowed right now.',
  ROOM_FULL: 'That room has no free bed.',
  FORBIDDEN: 'Your account cannot do that.',
  NOT_FOUND: 'We could not find that. It may have been removed.',
  CONFLICT: 'That clashes with something that already exists.',
  INSUFFICIENT_STOCK: 'There is not enough stock for that.',
};

export class ApiError extends Error {
  readonly status: number;
  readonly problem: ProblemBody;

  constructor(status: number, problem: ProblemBody) {
    super(ApiError.describe(status, problem));
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }

  get code(): ErrorCode | undefined {
    return this.problem.code;
  }

  get detail(): string | undefined {
    return this.problem.detail;
  }

  /** Field errors from a 422, keyed by field name. */
  get errors(): Record<string, string> {
    return this.problem.errors ?? {};
  }

  get requestId(): string | undefined {
    return this.problem.requestId;
  }

  /** A 404 because the route itself does not exist on this server (feature not deployed yet). */
  get isMissingRoute(): boolean {
    return this.status === 404 && (this.problem.detail ?? '').startsWith('No route');
  }

  private static describe(status: number, p: ProblemBody): string {
    if (status === 0) return 'Could not reach the server. Check your connection and try again.';
    if (status === 404 && (p.detail ?? '').startsWith('No route')) {
      return 'This part of Nestly is not switched on for your PG yet.';
    }
    if (status === 422 && p.errors && Object.keys(p.errors).length > 0) {
      const first = Object.entries(p.errors)[0];
      if (first) return `${humanField(first[0])} ${first[1]}`;
    }
    if (p.detail) return p.detail;
    if (p.code && FRIENDLY[p.code]) return FRIENDLY[p.code] as string;
    if (status === 429) return 'Too many attempts. Wait a minute and try again.';
    if (status >= 500) return 'The server had a problem. Try again in a moment.';
    return p.title || `Request failed (${status}).`;
  }
}

function humanField(name: string): string {
  const spaced = name.replace(/([A-Z])/g, ' $1').replace(/[._]/g, ' ').trim().toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1] as string) : null;
}

export function buildUrl(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

const REFRESH_LOCK = 'nestly-refresh';

/**
 * Runs a refresh while holding a cross-tab Web Lock, so two tabs never post the same rotating
 * refresh cookie at once (the server's reuse detection would end the session). Each tab keeps
 * its access token in memory, so a tab that waited still refreshes, just after the other tab
 * finished and the browser holds the rotated cookie. Without Web Locks this falls back to the
 * in-tab single flight in ApiClient.refresh().
 */
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== 'function') return fn();
  return locks.request(REFRESH_LOCK, { mode: 'exclusive' }, async (): Promise<T> => await fn()) as Promise<T>;
}

type SessionListener = (me: Me | null) => void;

export class ApiClient {
  private token: string | null = null;
  private me: Me | null = null;
  private refreshing: Promise<boolean> | null = null;
  private readonly listeners = new Set<SessionListener>();

  get currentMe(): Me | null {
    return this.me;
  }

  get accessToken(): string | null {
    return this.token;
  }

  /** Subscribes to sign-in / sign-out / profile changes. Returns an unsubscribe function. */
  onSession(fn: SessionListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  setSession(token: string | null, me: Me | null): void {
    this.token = token;
    this.me = me;
    for (const fn of this.listeners) fn(me);
  }

  /** Replaces the cached Me (after a profile edit) without touching the token. */
  updateMe(me: Me): void {
    this.setSession(this.token, me);
  }

  acceptAuth(res: AuthRes): Me {
    this.setSession(res.accessToken, res.me);
    return res.me;
  }

  private async send(path: string, opts: RequestOptions): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const csrf = readCookie('csrf');
    if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
    return fetch(buildUrl(path, opts.query), {
      method,
      headers,
      body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
      credentials: 'same-origin',
      signal: opts.signal,
    });
  }

  /** Sends a request, refreshing the session once on 401. Returns the raw Response if ok. */
  async raw(path: string, opts: RequestOptions = {}): Promise<Response> {
    const isAuth = path.startsWith('/api/auth/') || path.startsWith('/api/public/');
    let res: Response;
    try {
      res = await this.send(path, opts);
      // A failed refresh clears the session; the router's auth guard then sends the user to /login.
      if (res.status === 401 && opts.retry !== false && !isAuth && (await this.refresh())) {
        res = await this.send(path, opts);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      throw new ApiError(0, {});
    }
    if (!res.ok) throw await toError(res);
    return res;
  }

  async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await this.raw(path, opts);
    if (res.status === 204) return null as T;
    const type = res.headers.get('Content-Type') ?? '';
    if (!type.includes('json')) return (await res.text()) as unknown as T;
    return (await res.json()) as T;
  }

  get<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.request<T>(path, { query, signal });
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'POST', body });
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PUT', body });
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PATCH', body });
  }

  del<T = null>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE' });
  }

  /** Fetches bytes with the auth header (files are not public, so <img src> cannot be used). */
  async blob(path: string, signal?: AbortSignal): Promise<Blob> {
    const res = await this.raw(path, { signal });
    return res.blob();
  }

  /**
   * Exchanges the refresh cookie for a new access token. Every concurrent caller shares one
   * in-flight call. Resolves false (and clears the session) when there is no valid session.
   */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const out = await withRefreshLock(() =>
            this.request<AuthRes>('/api/auth/refresh', { method: 'POST', retry: false }),
          );
          this.setSession(out.accessToken, out.me);
          return true;
        } catch {
          this.setSession(null, null);
          return false;
        } finally {
          this.refreshing = null;
        }
      })();
    }
    return this.refreshing;
  }

  async logout(): Promise<void> {
    try {
      await this.request<null>('/api/auth/logout', { method: 'POST', retry: false });
    } catch {
      // The cookie may already be gone; signing out locally is what matters.
    } finally {
      this.setSession(null, null);
    }
  }
}

async function toError(res: Response): Promise<ApiError> {
  const type = res.headers.get('Content-Type') ?? '';
  let body: unknown = null;
  try {
    body = type.includes('json') ? await res.json() : await res.text();
  } catch {
    body = null;
  }
  const problem: ProblemBody =
    body && typeof body === 'object'
      ? (body as ProblemBody)
      : { title: res.statusText, detail: typeof body === 'string' && body.length > 0 && body.length < 200 ? body : undefined };
  if (!problem.requestId) problem.requestId = res.headers.get('X-Request-Id') ?? undefined;
  return new ApiError(res.status, problem);
}

export const api = new ApiClient();
