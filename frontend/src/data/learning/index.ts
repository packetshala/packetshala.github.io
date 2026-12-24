import type { Module, Topic } from '../types';
import { m1 } from './m1';
import { m2 } from './m2';
import { m3 } from './m3';
import { m4 } from './m4';
import { m5 } from './m5';
import { m6 } from './m6';
import { m7 } from './m7';
import { m8 } from './m8';

export const MODULES: Module[] = [m1, m2, m3, m4, m5, m6, m7, m8];

export interface TopicRef extends Topic {
  module: Module;
}

export const ALL_TOPICS: TopicRef[] = MODULES.flatMap((m) => m.topics.map((t) => ({ ...t, module: m })));
export const topicById = (id: string) => ALL_TOPICS.find((t) => t.id === id);
export const moduleOfTopic = (id: string) => MODULES.find((m) => m.topics.some((t) => t.id === id));
