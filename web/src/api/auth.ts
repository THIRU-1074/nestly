import { api } from './client';
import type { AuthRes, ChallengeRes, JoinReq, LoginReq, Me, SignupReq } from './types';

export const authApi = {
  challenge: () => api.post<ChallengeRes>('/api/auth/challenge'),
  login: (req: LoginReq) => api.post<AuthRes>('/api/auth/login', req),
  join: (req: JoinReq) => api.post<AuthRes>('/api/auth/join', req),
  signup: (req: SignupReq) => api.post<AuthRes>('/api/public/signup', req),
  refresh: () => api.refresh(),
  logout: () => api.logout(),
  me: () => api.get<Me>('/api/me'),
};
