// Sample file contents, verbatim from design/source Desktop.dc.html (agSource). No file is read.
import type { ProjectId } from './sessions'

const T: Record<string, string[]> = {
  'devpulse:package.json': ['{', '  "name": "devpulse",', '  "scripts": {', '    "dev": "vite",', '    "test": "vitest run"', '  }', '}'],
  'devpulse:src/api/pulse.ts': ["import type { Pulse } from './types';", '', 'export async function getPulse(repo: string): Promise<Pulse> {', "  const res = await fetch('/v2/repos/' + repo + '/pulse');", '  return res.json();', '}'],
  'devpulse:src/api/types.ts': ['export interface Pulse {', '  score: number;', '  updatedAt: string;', '}'],
  'devpulse:src/api/legacyScore.ts': ['// v1 scoring, no longer imported', 'export const legacy = (n: number) => n * 10;'],
  'devpulse:src/ui/Dashboard.tsx': ['export function Dashboard() {', '  return <Panel title="Pulse" />;', '}'],
  'devpulse:tests/pulse.test.ts': ["it('requests the pulse', async () => {", "  await getPulse('r1');", "  expect(url).toBe('/v1/repos/r1/pulse');", '});'],
  'devpulse:tests/types.test.ts': ["it('keeps the pulse shape', () => {", '  expect(sample.score).toBeNumber();', '});'],
  'devpulse:docs/api.md': ['# Pulse API', '', 'GET /v2/repos/:id/pulse', 'Returns score and updatedAt.'],
  'moodmenu:src/menu/score.ts': ['export function score(dish: Dish, mood: Mood) {', '  return dish.tags.filter((t) => mood.likes.includes(t)).length;', '}'],
  'moodmenu:tests/score.test.ts': ["it('scores a matching tag', () => {", '  expect(score(soup, cosy)).toBe(1);', '});'],
  'parallel:src/story/timeline.ts': ['export const order = (events: Event[]) =>', '  events.sort((a, b) => a.at - b.at);'],
  'parallel:tests/branch.test.ts': ["it('keeps branch order', () => {", '  expect(order(fork).map(id)).toEqual([1, 2, 3]);', '});']
}

export const sourceOf = (project: ProjectId, path: string): string[] => T[project + ':' + path] ?? ['// Sample file: ' + path, '// Its contents are not part of this prototype.']
