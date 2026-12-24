import type { Lab } from '../types';
import { beginnerLabs } from './beginner';
import { intermediateLabs } from './intermediate';
import { advancedLabs } from './advanced';
import { ccna2Labs } from './ccna2';

export const ALL_LABS: Lab[] = [...beginnerLabs, ...intermediateLabs, ...advancedLabs, ...ccna2Labs];
export const labById = (id: string) => ALL_LABS.find((l) => l.id === id);
