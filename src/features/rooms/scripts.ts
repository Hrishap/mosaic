// The room scripts and sample text, ported verbatim from design/source Desktop.dc.html (rmBase, rmScript, rmDefaults, rmKind). Nothing here runs.
import type { AgentId } from '../agents/engine'
import { sourceOf } from '../agents/source'
import type { ProjectId } from '../agents/sessions'

export type Line = [text: string, cls: string]
export type FileSt = 'A' | 'M' | 'D'
export type FileChange = { path: string; st: FileSt; after: string[] | null }
export type TestRun = { by: string; passed: number; failed: number; skipped: number; out: string[] }
export type NeedCat = 'run' | 'net' | 'folder'
export type Need = { cat: NeedCat; title: string; target: string; reason: string; impact: string; yes: Line[]; no: Line[]; tests?: TestRun }
export type Step = { stage: string; op: string; say: Line[]; files: FileChange[]; need?: Need; tests?: TestRun }
export type Script = { summary: string; steps: Step[] }

const L = (t: string, c = ''): Line => [t, c]
const F = (path: string, st: FileSt, after: string[] | null): FileChange => ({ path, st, after })
const S = (stage: string, op: string, more: Partial<Step> = {}): Step => ({ stage, op, say: [], files: [], ...more })
const T = (by: string, passed: number, failed: number, skipped: number, out: string[]): TestRun => ({ by, passed, failed, skipped, out })

const BASE: Record<string, string[]> = {
  'devpulse:docs/api-v2.md': ['# Pulse API v2', '', 'GET /v2/repos/:id/pulse', '', 'Returns score and updatedAt.'],
  'devpulse:tests/pulse.test.ts': ["import { getPulse } from '../src/api/pulse';", '', "it('requests the pulse', async () => {", "  await getPulse('r1');", "  expect(url).toBe('/v1/repos/r1/pulse');", '});'],
  'moodmenu:src/ui/SignIn.tsx': ['export function SignIn() {', '  return <p>Sign in is not built yet.</p>;', '}'],
  'moodmenu:src/menu/filters.ts': ['export const byTag = (list: Dish[], tag: string) =>', '  list.filter((d) => d.tags.includes(tag));'],
  'parallel:src/story/branch.ts': ['export function branch(from: Event, name: string) {', '  return { ...from, branch: name };', '}'],
}

/** The file as it is on the base branch, or null when the sample has no such file. */
export function baseOf(project: string, path: string): string[] | null {
  const own = BASE[project + ':' + path]
  if (own) return own
  const lines = sourceOf(project as ProjectId, path) // an unknown project gets the placeholder
  return lines[1] === '// Its contents are not part of this prototype.' ? null : lines
}

export const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 26) || 'task'

const SCRIPTS: Record<string, Script> = {
  'devpulse:implement': { summary: 'Added a 30 second response cache in src/api/cache.ts, used it from getPulse and removed the unused v1 scorer. It does not clear the cache after writes.', steps: [
    S('Planning', 'Reading the request code', { say: [L('read   src/api/pulse.ts'), L('read   src/api/types.ts'), L('plan   cache responses per repository for 30 s')] }),
    S('Implementing', 'Writing the cache', { say: [L('create src/api/cache.ts', 'ok')], files: [F('src/api/cache.ts', 'A', ['type Entry = { value: unknown; until: number };', 'const store = new Map<string, Entry>();', '', 'export const cache = {', '  get<T>(key: string): T | undefined {', '    const hit = store.get(key);', '    return hit && hit.until > Date.now() ? (hit.value as T) : undefined;', '  },', '  set(key: string, value: unknown, ttl: number) {', '    store.set(key, { value, until: Date.now() + ttl });', '  },', '  delete(key: string) {', '    store.delete(key);', '  }', '};'])] }),
    S('Implementing', 'Using the cache in getPulse', { say: [L('edit   src/api/pulse.ts'), L('delete src/api/legacyScore.ts (no longer imported)', 'warn')], files: [F('src/api/pulse.ts', 'M', ["import type { Pulse } from './types';", "import { cache } from './cache';", '', 'export async function getPulse(repo: string): Promise<Pulse> {', '  const hit = cache.get<Pulse>(repo);', '  if (hit) return hit;', "  const res = await fetch('/v2/repos/' + repo + '/pulse');", '  const pulse: Pulse = await res.json();', '  cache.set(repo, pulse, 30_000);', '  return pulse;', '}']), F('src/api/legacyScore.ts', 'D', null)] }),
    S('Testing', 'Running the tests', { need: { cat: 'run', title: 'run npm test', target: 'npm test  (in its own working copy)', reason: 'Check the cache change against the existing tests.', impact: 'The test script runs code from this project. What it does cannot be undone by MOSAIC.', yes: [L('$ npm test'), L('14 passed · 1 failed · 1 skipped', 'warn'), L('fail  pulse.test.ts expects /v1, code requests /v2 (already failing on the base branch)', 'dim')], no: [L('tests not run', 'warn')], tests: T('npm test in Claude Code’s copy', 14, 1, 1, ['✓ types.test.ts  keeps the pulse shape', '✗ pulse.test.ts  requests the pulse', '    expected "/v1/repos/r1/pulse"', '    received "/v2/repos/r1/pulse"', '- dashboard.test.ts  renders trend (skipped)']) } }),
    S('Reviewing changes', 'Summarising the changes', { say: [L('note   cache entries are not cleared after writes', 'warn')] }),
  ] },
  'devpulse:review': { summary: 'getPulse ignores failed responses and has no way to clear stale data. Proposes an error check and invalidatePulse, and documents both. Its version has no expiry time.', steps: [
    S('Reading', 'Reading the current implementation', { say: [L('read   src/api/pulse.ts'), L('read   src/api/types.ts'), L('found  a failed response is parsed as data', 'warn')] }),
    S('Reading', 'Looking for the API specification', { need: { cat: 'folder', title: 'read a documentation folder', target: '~/Documents/api-specs  (read only)', reason: 'The v2 specification says how clients must treat writes.', impact: 'Text from this folder is read and sent to OpenAI along with the task.', yes: [L('read   ~/Documents/api-specs/pulse-v2.md', 'ok'), L('spec   clients must drop cached data after a write')], no: [L('specification not read; reviewing from the code alone', 'warn')] } }),
    S('Proposing', 'Adding invalidation and error handling', { say: [L('edit   src/api/pulse.ts')], files: [F('src/api/pulse.ts', 'M', ["import type { Pulse } from './types';", '', 'const seen = new Map<string, Pulse>();', 'export const invalidatePulse = (repo: string) => seen.delete(repo);', '', 'export async function getPulse(repo: string): Promise<Pulse> {', '  const hit = seen.get(repo);', '  if (hit) return hit;', "  const res = await fetch('/v2/repos/' + repo + '/pulse');", "  if (!res.ok) throw new Error('Pulse request failed: ' + res.status);", '  const pulse: Pulse = await res.json();', '  seen.set(repo, pulse);', '  return pulse;', '}'])] }),
    S('Reviewing changes', 'Writing up the findings', { say: [L('edit   docs/api-v2.md', 'ok')], files: [F('docs/api-v2.md', 'M', ['# Pulse API v2', '', 'GET /v2/repos/:id/pulse', '', 'Returns score and updatedAt.', '', '## Errors', 'A non-2xx response throws. Do not read its body as data.', '', '## Caching', 'Call invalidatePulse(id) after any write to the repository.'])] }),
  ] },
  'devpulse:tests': { summary: 'The pulse test still expects the v1 address and nothing tests a failed response. Fixed the first and added a test for the second.', steps: [
    S('Analysing tests', 'Reading the test files', { say: [L('read   tests/pulse.test.ts'), L('read   tests/types.test.ts'), L('found  no test for a failed response', 'warn')] }),
    S('Analysing tests', 'Reading the last test report', { say: [L('read   coverage/last-run.json (sample report)'), L('12 passed · 1 failed · 1 skipped · 61% lines', 'warn')], tests: T('last recorded run, read by Gemini CLI', 12, 1, 1, ['✓ types.test.ts  keeps the pulse shape', '✗ pulse.test.ts  requests the pulse', '    expected "/v1/repos/r1/pulse"', '- dashboard.test.ts  renders trend (skipped)', 'line coverage 61% (sample figure)']) }),
    S('Analysing tests', 'Checking the test library docs', { need: { cat: 'net', title: 'access the internet', target: 'https://vitest.dev/api/expect  (read documentation)', reason: 'Confirm how to assert that a promise rejects.', impact: 'Connects to a site outside the provider’s service. The request reveals your network address to it.', yes: [L('fetch  vitest.dev/api/expect', 'ok')], no: [L('no network; using the patterns already in the tests', 'warn')] } }),
    S('Writing tests', 'Adding the missing tests', { say: [L('edit   tests/pulse.test.ts   /v1 → /v2'), L('create tests/errors.test.ts', 'ok')], files: [F('tests/pulse.test.ts', 'M', ["import { getPulse } from '../src/api/pulse';", '', "it('requests the pulse', async () => {", "  await getPulse('r1');", "  expect(url).toBe('/v2/repos/r1/pulse');", '});']), F('tests/errors.test.ts', 'A', ["import { getPulse } from '../src/api/pulse';", '', "it('rejects when the server returns an error', async () => {", '  reply(500);', "  await expect(getPulse('r2')).rejects.toThrow('500');", '});'])] }),
  ] },
  'moodmenu:auth': { summary: 'Added an expiring session helper and a sign-in view.', steps: [
    S('Planning', 'Reading the interface', { say: [L('read   src/ui/SignIn.tsx')] }),
    S('Implementing', 'Writing the session helper', { say: [L('create src/auth/session.ts', 'ok')], files: [F('src/auth/session.ts', 'A', ['const HOUR = 3_600_000;', 'export const startSession = (user: string) =>', '  ({ user, until: Date.now() + HOUR });', 'export const isLive = (s: { until: number }) => s.until > Date.now();'])] }),
    S('Implementing', 'Building the sign-in view', { say: [L('edit   src/ui/SignIn.tsx')], files: [F('src/ui/SignIn.tsx', 'M', ['export function SignIn({ onSignIn }: { onSignIn: () => void }) {', '  return <button onClick={onSignIn}>Continue with your provider</button>;', '}'])] }),
  ] },
  'moodmenu:authreview': { summary: 'Added tests for session expiry.', steps: [
    S('Reading', 'Reading the plan', { say: [L('read   room objective')] }),
    S('Writing tests', 'Testing expiry', { say: [L('create tests/auth.test.ts', 'ok')], files: [F('tests/auth.test.ts', 'A', ["it('expires a session', () => {", '  expect(isLive({ until: Date.now() - 1 })).toBe(false);', '});'])], tests: T('npm test in Codex’s copy', 15, 0, 0, ['✓ auth.test.ts  expires a session', '✓ score.test.ts  scores a matching tag']) }),
  ] },
  'parallel:perf': { summary: 'Stopped the timeline from re-sorting the stored array on every read.', steps: [
    S('Measuring', 'Finding repeated work', { say: [L('read   src/story/timeline.ts'), L('found  sort() mutates the stored array', 'warn')] }),
    S('Implementing', 'Sorting a copy once', { say: [L('edit   src/story/timeline.ts')], files: [F('src/story/timeline.ts', 'M', ['const memo = new WeakMap<Event[], Event[]>();', 'export const order = (events: Event[]) => {', '  let out = memo.get(events);', '  if (!out) memo.set(events, (out = [...events].sort((a, b) => a.at - b.at)));', '  return out;', '};'])] }),
    S('Testing', 'Running the tests', { need: { cat: 'run', title: 'run npm test', target: 'npm test  (in its own working copy)', reason: 'Confirm the ordering is unchanged.', impact: 'The test script runs code from this project.', yes: [L('$ npm test'), L('9 passed', 'ok')], no: [L('tests not run', 'warn')], tests: T('npm test in Claude Code’s copy', 9, 0, 0, ['✓ branch.test.ts  keeps branch order']) } }),
    S('Reviewing changes', 'Summarising', { say: [L('note   memo is keyed by the array object', 'dim')] }),
  ] },
}

export function scriptFor(project: string, task: { kind: string; title: string; text: string }): Script {
  const known = SCRIPTS[project + ':' + task.kind]
  if (known) return known
  const title = task.title || task.kind
  const file = 'notes/' + slug(title) + '.md'
  return { summary: `Wrote its findings to ${file}. Custom tasks produce a sample note.`, steps: [
    S('Reading', 'Reading the project', { say: [L('read   project files')] }),
    S('Working', 'Working on the task', { say: [L('task   ' + (task.title || 'custom task'))] }),
    S('Reviewing changes', 'Writing a note', { say: [L('create ' + file, 'ok')], files: [F(file, 'A', ['# ' + (task.title || 'Task'), '', task.text, '', 'Sample output: this prototype does not run the task.'])] }),
  ] }
}

const KINDS: Record<string, string> = { 'devpulse:claude': 'implement', 'devpulse:codex': 'review', 'devpulse:gemini': 'tests', 'moodmenu:claude': 'auth', 'moodmenu:codex': 'authreview', 'parallel:claude': 'perf' }

/** Each prepared script is used once per room; a second session of the same agent gets a generic one. */
export function kindFor(project: string, agent: AgentId, used: string[]): string {
  const kind = KINDS[project + ':' + agent]
  return kind && !used.includes(kind) ? kind : 'generic'
}

type Defaults = [title: string, text: string, expect: string, files: string, branch: string]
const DEFAULTS: Record<string, Defaults> = {
  'devpulse:claude': ['Implement API response caching', 'Cache getPulse responses per repository for a short time. Keep the public signature.', 'Code change with tests run', 'src/api/pulse.ts', 'agent/claude-api-cache'],
  'devpulse:codex': ['Review the API implementation', 'Review the current request code and identify architectural issues, including cache invalidation and error handling.', 'Findings and a proposed change', 'src/api/pulse.ts, docs/api-v2.md', 'agent/codex-api-review'],
  'devpulse:gemini': ['Analyse test coverage', 'Analyse the existing tests and add what is missing.', 'Coverage notes and new tests', 'tests/', 'agent/gemini-test-coverage'],
  'moodmenu:claude': ['Add a sign-in session', 'Add an expiring session and a sign-in view. Do not store passwords.', 'Code change', 'src/ui/SignIn.tsx', ''],
  'moodmenu:codex': ['Test session expiry', 'Write tests for how a session expires.', 'Tests', 'tests/', ''],
  'parallel:claude': ['Speed up the timeline', 'Find repeated work when the timeline is read and remove it.', 'Code change with tests run', 'src/story/timeline.ts', ''],
}

export function defaultsFor(project: string, agent: AgentId) {
  const [title, text, expect, files, branch] = DEFAULTS[project + ':' + agent] ?? ['', '', 'A written result', '', '']
  return { title, text, expect, files, branch }
}
