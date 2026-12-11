// Projects and the three prepared scripts, ported verbatim from design/source Desktop.dc.html (agProjects, agScript). Nothing here runs.
import type { Cat, Change, LogClass, ProjectId } from './sessions'

export type Project = { name: string; dir: string; branch: string; space: 'dev' | ''; note: string; tree: string[]; task: string }
type Line = [string, LogClass]
export type Need = { cat: Cat; title: string; cmd: string; reason: string; impact: string; yes: Line[]; no: Line[]; yesCh?: Change[]; noCh?: Change[]; flag?: 'tested' | 'covered' }
export type Step = { op: string; say?: Line[]; read?: string[]; writes?: number; ch?: Change[]; need?: Need }

export const PROJECT_IDS = ['devpulse', 'moodmenu', 'parallel'] as const

export const PROJECTS: Record<ProjectId, Project> = {
  devpulse: { name: 'DevPulse', dir: '~/Projects/devpulse', branch: 'feat/api-v2', space: 'dev', note: 'Dashboard for repository health', tree: ['package.json', 'src/api/pulse.ts', 'src/api/types.ts', 'src/api/legacyScore.ts', 'src/ui/Dashboard.tsx', 'tests/pulse.test.ts', 'tests/types.test.ts', 'docs/api.md'], task: 'Add a score trend to getPulse' },
  moodmenu: { name: 'MoodMenu', dir: '~/Projects/moodmenu', branch: 'main', space: '', note: 'Meal suggestions by mood', tree: ['package.json', 'src/menu/score.ts', 'src/menu/filters.ts', 'src/ui/MenuCard.tsx', 'tests/score.test.ts', 'docs/README.md'], task: 'Write tests for menu scoring' },
  parallel: { name: 'ParallelLives', dir: '~/Projects/parallel-lives', branch: 'story-graph', space: '', note: 'Branching story editor', tree: ['package.json', 'src/story/branch.ts', 'src/story/timeline.ts', 'src/ui/Graph.tsx', 'tests/branch.test.ts', 'docs/design.md'], task: 'Fix timeline ordering across branches' },
}

const L = (t: string, c: LogClass = ''): Line => [t, c]
const C = (path: string, st: Change['st'], add: number, del: number, diff: Change['diff']): Change => ({ path, st, add, del, diff })

export const SCRIPTS: Record<ProjectId, Step[]> = {
  devpulse: [
    { op: 'Reading the project structure', say: [L('  read   package.json'), L('  read   src/api/pulse.ts'), L('  read   src/api/types.ts')], read: ['package.json', 'src/api/pulse.ts', 'src/api/types.ts'] },
    { op: 'Reading the tests', say: [L('  read   tests/pulse.test.ts'), L('  note   pulse.ts imports PulseScore from ../shared-types', 'warn')], read: ['tests/pulse.test.ts'] },
    { op: 'Asking to read a second folder', need: { cat: 'folder', title: 'read another folder', cmd: 'read ~/Projects/shared-types', reason: 'getPulse imports the PulseScore type from this folder.', impact: 'File contents from shared-types are read and sent to the provider. Nothing in it is changed.', yes: [L('  read   ~/Projects/shared-types/pulse-score.ts', 'ok')], no: [L('  skipped shared-types · the type is written locally instead', 'warn')] } },
    { op: 'Writing the trend calculation', writes: 1, say: [L('  create src/api/trend.ts', 'ok'), L('+ export const trend = (now: number, before: number) =>'), L('+   now - before;'), L('  edit   src/api/pulse.ts   +4 −1'), L('  delete src/api/legacyScore.ts (no importers)', 'warn')], ch: [C('src/api/trend.ts', 'A', 2, 0, [['+', 'export const trend = (now: number, before: number) =>'], ['+', '  now - before;']]), C('src/api/pulse.ts', 'M', 4, 1, [[' ', "const res = await fetch('/v2/repos/' + repo + '/pulse');"], ['-', 'return res.json();'], ['+', 'const data = await res.json();'], ['+', 'return {'], ['+', '  ...data, trend: trend(data.score, data.previous),'], ['+', '};']]), C('src/api/legacyScore.ts', 'D', 0, 2, [['-', '// v1 scoring, no longer imported'], ['-', 'export const legacy = (n: number) => n * 10;']])] },
    { op: 'Asking to run the tests', need: { cat: 'run', title: 'run a command', cmd: 'npm test', reason: 'Run the project’s test suite to verify the changes.', impact: 'The test script runs code from this project. What it does cannot be undone by MOSAIC.', yes: [L('  $ npm test'), L('  46 passed · 2 failed (tests/pulse.test.ts still expects /v1)', 'warn')], no: [L('  tests not run', 'err')], flag: 'tested' } },
    { op: 'Updating the outdated test', writes: 1, say: [L('  edit   tests/pulse.test.ts   /v1 → /v2')], ch: [C('tests/pulse.test.ts', 'M', 1, 1, [['-', "expect(url).toBe('/v1/repos/r1/pulse');"], ['+', "expect(url).toBe('/v2/repos/r1/pulse');"]])] },
    { op: 'Asking to change package.json', need: { cat: 'edit', title: 'modify a project file', cmd: 'edit package.json  (+1 line)', reason: 'Add a "test:trend" script so the new check can run on its own.', impact: 'package.json controls scripts and dependencies, so MOSAIC asks even when editing is allowed.', yes: [L('  edit   package.json   +1', 'ok')], yesCh: [C('package.json', 'M', 1, 0, [['+', '"test:trend": "vitest run trend",']])], no: [L('  package.json left unchanged', 'warn')] } },
    { op: 'Asking for internet access', need: { cat: 'net', title: 'access the internet', cmd: 'npm install -D @vitest/coverage-v8', reason: 'Download a coverage tool to measure how much of the new code is tested.', impact: 'Downloads a package from the npm registry. Install scripts can run code on this computer.', yes: [L('  installed coverage tool'), L('  new code covered by tests: 2 of 2 functions', 'ok')], no: [L('  coverage not measured', 'warn')], flag: 'covered' } },
    { op: 'Writing documentation', writes: 1, say: [L('  edit   docs/api.md   +2')], ch: [C('docs/api.md', 'M', 2, 0, [['+', 'The response also includes `trend`:'], ['+', 'score now minus score before.']])] },
  ],
  moodmenu: [
    { op: 'Reading the scoring code', say: [L('  read   src/menu/score.ts'), L('  read   tests/score.test.ts')], read: ['src/menu/score.ts', 'tests/score.test.ts'] },
    { op: 'Writing tests', writes: 1, say: [L('  create tests/score.edge.test.ts', 'ok'), L('  edit   tests/score.test.ts   +6')], ch: [C('tests/score.edge.test.ts', 'A', 3, 0, [['+', "it('scores nothing for an empty mood', () => {"], ['+', '  expect(score(soup, none)).toBe(0);'], ['+', '});']]), C('tests/score.test.ts', 'M', 3, 0, [['+', "it('counts two tags', () => {"], ['+', '  expect(score(stew, cosy)).toBe(2);'], ['+', '});']])] },
    { op: 'Asking to run the tests', need: { cat: 'run', title: 'run a command', cmd: 'npm test', reason: 'Check that the new tests pass.', impact: 'The test script runs code from this project.', yes: [L('  $ npm test'), L('  14 passed', 'ok')], no: [L('  tests not run', 'err')], flag: 'tested' } },
    { op: 'Writing a short note', writes: 1, say: [L('  edit   docs/README.md   +1')], ch: [C('docs/README.md', 'M', 1, 0, [['+', 'Scoring edge cases are covered in tests/score.edge.test.ts.']])] },
  ],
  parallel: [
    { op: 'Reading the story graph', say: [L('  read   src/story/timeline.ts'), L('  read   tests/branch.test.ts'), L('  found  sort() ignores the branch id', 'warn')], read: ['src/story/timeline.ts', 'tests/branch.test.ts'] },
    { op: 'Fixing the ordering', writes: 1, say: [L('  edit   src/story/timeline.ts   +2 −1')], ch: [C('src/story/timeline.ts', 'M', 2, 1, [['-', '  events.sort((a, b) => a.at - b.at);'], ['+', '  [...events].sort((a, b) =>'], ['+', '    a.at - b.at || a.branch - b.branch);']])] },
    { op: 'Asking to run the tests', need: { cat: 'run', title: 'run a command', cmd: 'npm test', reason: 'Confirm the ordering fix.', impact: 'The test script runs code from this project.', yes: [L('  $ npm test'), L('  9 passed', 'ok')], no: [L('  tests not run', 'err')], flag: 'tested' } },
  ],
}
