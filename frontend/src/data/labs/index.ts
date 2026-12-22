import type { Lab } from '../types';
import { beginnerLabs } from './beginner';
import { intermediateLabs } from './intermediate';
import { advancedLabs } from './advanced';

export const ALL_LABS: Lab[] = [...beginnerLabs, ...intermediateLabs, ...advancedLabs];
export const labById = (id: string) => ALL_LABS.find((l) => l.id === id);
