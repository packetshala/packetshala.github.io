import { expect, it } from 'vitest';
import html from '../../../../docs/index.html?raw';
import { ALL_LABS } from '../labs';
import { ALL_TOPICS, MODULES } from '../learning';
import { OFFICES } from '../office';
import { QUIZ_BANK } from '../quiz';
import { TROUBLE } from '../trouble';
import { VERSION } from '../../lib/version';

// docs/index.html is the download website (GitHub Pages): what it promises must be in the app
it('the website shows the right numbers', () => {
  const shown = Object.fromEntries([...html.matchAll(/data-count="(\w+)">(\d+)</g)].map((m) => [m[1], Number(m[2])]));
  expect(shown).toEqual({ labs: ALL_LABS.length, tickets: TROUBLE.length, offices: OFFICES.length, lessons: ALL_TOPICS.length, questions: QUIZ_BANK.length });
  expect(html).toContain(`short lessons in ${MODULES.length} modules`);
  expect(html).toContain(`${ALL_LABS.length} labs, works offline`); // text for search engines
});

it('the browser version in docs/app was built from this version', () => {
  const files = import.meta.glob('../../../../docs/app/assets/index-*.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const js = Object.values(files);
  expect(js).toHaveLength(1);
  expect(js[0]).toContain(VERSION); // else: npm run build:web
});
