import { api } from './client';
import type { Feedback, FeedbackReq, FeedbackSummary, Poll, WeekMenu } from './types';

export const menuApi = {
  week: (weekStart?: string) => api.get<WeekMenu>('/api/menu', { weekStart }),
  saveWeek: (menu: WeekMenu) => api.put<WeekMenu>('/api/manage/menu', menu),

  polls: () => api.get<Poll[]>('/api/menu/polls'),
  createPoll: (question: string, options: string[], closesAt: string) =>
    api.post<Poll>('/api/manage/menu/polls', { question, options, closesAt }),
  vote: (pollId: number, optionId: number) => api.post<Poll>(`/api/menu/polls/${pollId}/vote`, { optionId }),
  closePoll: (pollId: number) => api.post<Poll>(`/api/manage/menu/polls/${pollId}/close`),

  sendFeedback: (req: FeedbackReq) => api.post<Feedback>('/api/menu/feedback', req),
  myFeedback: () => api.get<Feedback[]>('/api/menu/feedback/me'),
  feedbackSummary: (from?: string, to?: string) => api.get<FeedbackSummary[]>('/api/menu/feedback/summary', { from, to }),
};
