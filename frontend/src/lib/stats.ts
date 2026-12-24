import { useEffect, useState } from 'react';
import { api, type QuizAttempt, type EventRow } from './api';
import { useApp } from './store';
import { ALL_LABS } from '../data/labs';
import { ALL_TOPICS, MODULES } from '../data/learning';
import { TROUBLE } from '../data/trouble';
import { topicTitle } from '../data/quiz';

export interface TopicScore {
  topic: string;
  title: string;
  total: number;
  correct: number;
  pct: number;
}

/** Loads quiz attempts, activity and recent events from the backend (empty when offline). */
export function useActivityData() {
  const backendOk = useApp((s) => s.backendOk);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [activity, setActivity] = useState<{ total_minutes: number; series: { day: string; minutes: number }[] }>({ total_minutes: 0, series: [] });
  const [events, setEvents] = useState<EventRow[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!backendOk) return;
    api.attempts().then(setAttempts).catch(() => undefined);
    api.activity(30).then(setActivity).catch(() => undefined);
    api.events(30).then(setEvents).catch(() => undefined);
  }, [backendOk, tick]);
  return { attempts, activity, events, reload: () => setTick((t) => t + 1) };
}

export function topicScores(attempts: QuizAttempt[]): TopicScore[] {
  const m = new Map<string, { total: number; correct: number }>();
  for (const a of attempts)
    for (const d of a.details || []) {
      if (!d.topic || d.topic === 'practical') continue;
      const e = m.get(d.topic) || { total: 0, correct: 0 };
      e.total++;
      if (d.ok) e.correct++;
      m.set(d.topic, e);
    }
  return [...m.entries()].map(([topic, v]) => ({ topic, title: topicTitle(topic), ...v, pct: Math.round((100 * v.correct) / v.total) }));
}

export function useStats() {
  const { labs, topics, trouble } = useApp();
  const data = useActivityData();
  const labsDone = ALL_LABS.filter((l) => labs[l.id]?.status === 'completed').length;
  const labsStarted = ALL_LABS.filter((l) => labs[l.id]?.status === 'in_progress').length;
  const topicsDone = ALL_TOPICS.filter((t) => topics[t.id]?.completed).length;
  const troubleDone = TROUBLE.filter((p) => trouble[p.id]?.solved).length;
  const quizzes = data.attempts.filter((a) => a.mode !== 'practical');
  const quizAvg = quizzes.length ? Math.round(quizzes.reduce((s, a) => s + a.percent, 0) / quizzes.length) : 0;
  const bestExam = data.attempts.filter((a) => a.mode.startsWith('exam')).reduce((m, a) => Math.max(m, a.percent), 0);
  const scores = topicScores(quizzes);
  const weak = scores.filter((s) => s.total >= 2 && s.pct < 60).sort((a, b) => a.pct - b.pct);
  const strong = scores.filter((s) => s.total >= 3 && s.pct >= 80).sort((a, b) => b.pct - a.pct);
  // Overall CCNA readiness: 40% topics studied, 40% labs completed, 20% average quiz score.
  // Module 8 (advanced routing and VPN) goes further than CCNA, so it does not count here.
  const examTopics = ALL_TOPICS.filter((t) => t.module.id !== 'm8');
  const examLabs = ALL_LABS.filter((l) => !l.topic.startsWith('m8-'));
  const progress = Math.round(40 * (examTopics.filter((t) => topics[t.id]?.completed).length / examTopics.length) + 40 * (examLabs.filter((l) => labs[l.id]?.status === 'completed').length / examLabs.length) + 0.2 * quizAvg);
  const currentModule = MODULES.find((m) => m.topics.some((t) => !topics[t.id]?.completed)) ?? MODULES[MODULES.length - 1];
  const nextTopic = currentModule.topics.find((t) => !topics[t.id]?.completed);
  const nextLab = ALL_LABS.find((l) => labs[l.id]?.status === 'in_progress') ?? ALL_LABS.find((l) => labs[l.id]?.status !== 'completed');
  const nextTrouble = TROUBLE.find((p) => !trouble[p.id]?.solved);
  // practice time: the series covers the last 30 days (total_minutes is all-time)
  const series = data.activity.series;
  const minutes30 = series.reduce((a, d) => a + d.minutes, 0);
  const activeDays = series.filter((d) => d.minutes > 0).length;
  const todayMinutes = series.length ? series[series.length - 1].minutes : 0;
  // streak: days in a row with practice, ending today (or yesterday if nothing yet today)
  let streak = 0;
  for (let i = series.length - 1 - (todayMinutes > 0 ? 0 : 1); i >= 0 && series[i].minutes > 0; i--) streak++;
  return { ...data, minutes30, activeDays, todayMinutes, streak, labsDone, labsStarted, topicsDone, troubleDone, quizzes, quizAvg, bestExam, scores, weak, strong, progress, currentModule, nextTopic, nextLab, nextTrouble };
}
