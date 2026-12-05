import { api } from './client';
import type { Headcount, Leave, Meal, MealDay, MealStats, MealStatus, MyMeals, WeeklyPattern } from './types';

export const mealsApi = {
  mine: (from?: string, to?: string) => api.get<MyMeals>('/api/meals/me', { from, to }),
  savePattern: (pattern: WeeklyPattern) => api.put<MyMeals>('/api/meals/me/pattern', pattern),
  override: (date: string, meal: Meal, status: MealStatus) =>
    api.put<MealDay>('/api/meals/me/override', { date, meal, status }),
  leaves: () => api.get<Leave[]>('/api/meals/me/leaves'),
  addLeave: (from: string, to: string, reason: string) => api.post<Leave>('/api/meals/me/leaves', { from, to, reason }),
  deleteLeave: (id: number) => api.del(`/api/meals/me/leaves/${id}`),
  headcount: (date?: string) => api.get<Headcount>('/api/meals/headcount', { date }),
  stats: (days = 30) => api.get<MealStats>('/api/meals/stats', { days }),
};
