import { api } from './client';
import type { LeaderRow, Tournament, TournamentDetail } from './types';

export interface NewTournament {
  name: string;
  game: string;
  description: string;
  maxPlayers: number;
  registrationClosesAt: string;
  startsAt: string;
}

export const tournamentsApi = {
  list: () => api.get<Tournament[]>('/api/tournaments'),
  create: (req: NewTournament) => api.post<Tournament>('/api/tournaments', req),
  get: (id: number) => api.get<TournamentDetail>(`/api/tournaments/${id}`),
  register: (id: number) => api.post<Tournament>(`/api/tournaments/${id}/register`),
  unregister: (id: number) => api.del<Tournament>(`/api/tournaments/${id}/register`),
  start: (id: number) => api.post<TournamentDetail>(`/api/tournaments/${id}/start`),
  recordResult: (id: number, matchId: number, winnerId: number, score: string) =>
    api.post<TournamentDetail>(`/api/tournaments/${id}/matches/${matchId}/result`, { winnerId, score }),
  cancel: (id: number) => api.post<Tournament>(`/api/tournaments/${id}/cancel`),
  leaderboard: () => api.get<LeaderRow[]>('/api/tournaments/leaderboard'),
};
