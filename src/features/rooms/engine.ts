// Agent Rooms rules, ported from design/source Desktop.dc.html (rm*). Pure: no timers, no storage. No worktree, branch, test, command or merge is real.
import { AGENT_IDS, looksSecret, obj, pick, str, type AgentData, type AgentId } from '../agents/engine'
import { AGENTS } from '../agents/fixtures'
import { PROJECT_IDS, PROJECTS } from '../agents/scripts'
import { baseOf, defaultsFor, kindFor, scriptFor, slug, type FileSt, type Line, type Need, type NeedCat, type TestRun } from './scripts'

const TASK_STATES = ['queued', 'working', 'waiting', 'paused', 'done', 'stopped', 'failed'] as const
export type TaskState = (typeof TASK_STATES)[number]
const PHASES = ['running', 'stopped', 'closed', 'merged'] as const
const REVIEW_STATES = ['none', 'accepted', 'rejected', 'changes', 'conflict', 'open'] as const
export type ReviewState = (typeof REVIEW_STATES)[number]
const STAGES = ['none', 'preview', 'merging', 'failed', 'done'] as const
export const PRIORITIES = ['High', 'Normal', 'Low'] as const

export type Task = {
  id: string; agent: AgentId; title: string; text: string; priority: string; expect: string; files: string; context: string[]
  kind: string; branch: string; deps: string[]; st: TaskState; i: number; grants: Partial<Record<NeedCat, boolean>>; denied: string[]
  log: Line[]; tests: TestRun | null; mins: number; last: string; error: string
}
export type Event = { n: number; at: string; tid: string; text: string; tone: string }
export type Review = { state: ReviewState; pick: string | null; manual: string | null }
export type Room = {
  id: string; project: string; name: string; desc: string; objective: string; branch: string; phase: (typeof PHASES)[number]
  saved: boolean; started: string; clock: number; last: string; seq: number; tasks: Task[]; events: Event[]
  review: Record<string, Review>; shared: { id: string; text: string; at: string; got: string[] }[]; context: string[]
  /** Runs on the timer. Set when the person starts or opens it. */
  live?: boolean
  /** The person closed the room: it leaves the active list. A merged room stays merged. */
  closed?: boolean
  merge: { stage: (typeof STAGES)[number]; ack: boolean; ok: boolean; snapshot: string; fail?: boolean }
}
export type Project = { id: string; name: string; dir: string; branch: string; head: string; note: string; space: 'dev' | ''; tree: string[] }
export type Slot = { key: string; agent: AgentId; title: string; text: string; priority: string; expect: string; files: string; context: string[]; deps: string[]; branch: string }
export type Draft = { step: number; project: string; newName: string; name: string; desc: string; objective: string; agents: Slot[]; seq: number; err: string }
export type RoomsData = { rooms: Room[]; projects: Project[]; seq: number; view: 'list' | 'setup' | 'room'; sel: string | null; tab: string; draft: Draft | null }
/** What the person currently allows each agent. Read at every step and answer. */
export type Gate = { limits: AgentData['limits']; ready(a: AgentId): boolean; share(a: AgentId): boolean }
export type RoomFile = {
  path: string; props: { tid: string; agent: AgentId; st: FileSt; after: string[] | null }[]; conflict: boolean; base: string[] | null
  state: ReviewState; chosen: string | null; result: string[] | null | undefined; st: FileSt | 'C'; add: number; del: number
}

export const nameOf = (a: AgentId) => AGENTS[a].name
export const OPEN_STATES: TaskState[] = ['queued', 'working', 'waiting', 'paused']

/* ---------- projects ---------- */

const HEADS = { devpulse: '8c1f2e4', moodmenu: '41d9a0b', parallel: 'e70c315' }
export function projectsOf(own: Project[]): Record<string, Project> {
  const out: Record<string, Project> = {}
  for (const id of PROJECT_IDS) {
    const p = PROJECTS[id]
    const tree = id === 'devpulse' ? [...p.tree.filter((f) => f !== 'docs/api.md'), 'docs/api-v2.md'] : p.tree
    out[id] = { id, name: p.name, dir: p.dir, branch: p.branch, head: HEADS[id], note: p.note, space: p.space, tree }
  }
  for (const p of own) out[p.id] ??= p
  return out
}

/* ---------- rooms and events ---------- */

export const task = (id: string, agent: AgentId, more: Partial<Task>): Task => ({
  id, agent, title: '', text: '', priority: 'Normal', expect: '', files: '', context: [], kind: 'generic', branch: '', deps: [],
  st: 'queued', i: 0, grants: {}, denied: [], log: [], tests: null, mins: 0, last: '', error: '', ...more,
})

const room = (projects: Record<string, Project>, id: string, project: string, name: string, more: Partial<Room> = {}): Room => ({
  id, project, name, desc: '', objective: '', branch: projects[project].branch, phase: 'running', saved: false, started: 'Today', clock: 860, last: '14:20',
  seq: 1, tasks: [], events: [], review: {}, shared: [], context: [], merge: { stage: 'none', ack: false, ok: false, snapshot: '' }, ...more,
})

const hhmm = (t: number) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
export function addEvent(r: Room, tid: string, text: string, tone = ''): Room {
  const clock = r.clock + 1
  return { ...r, clock, last: hhmm(clock), events: [{ n: r.events.length + 1, at: hhmm(clock), tid, text, tone }, ...r.events].slice(0, 60) }
}
export const setTask = (r: Room, tid: string, patch: Partial<Task>): Room => ({ ...r, tasks: r.tasks.map((t) => (t.id === tid ? { ...t, ...patch } : t)) })

function withTasks(r: Room, tasks: Task[]): Room {
  let out = addEvent({ ...r, tasks, seq: tasks.length + 1 }, '', 'Room created')
  for (const t of tasks) out = addEvent(out, t.id, `${nameOf(t.agent)} assigned: ${t.title}`)
  return out
}

export function makeRoom(projects: Record<string, Project>, id: string, project: string, name: string, agents: AgentId[], more: Partial<Room> = {}): Room {
  const used: string[] = []
  const tasks = agents.map((agent, i) => {
    const kind = kindFor(project, agent, used)
    used.push(kind)
    const d = defaultsFor(project, agent)
    const title = d.title || 'Look into ' + name
    return task('t' + (i + 1), agent, { title, text: d.text || title, expect: d.expect, files: d.files, kind, branch: d.branch || `agent/${agent}-${slug(title)}` })
  })
  return withTasks(room(projects, id, project, name, more), tasks)
}

/* ---------- one step of one task ---------- */

/** Why the task may not go on at all, or '' when it may. Commands and internet off only skip their step. */
export function blocked(gate: Gate, a: AgentId): string {
  if (!gate.ready(a)) return `${nameOf(a)} is not connected`
  if (!gate.share(a)) return `Sending content to ${AGENTS[a].by} is off`
  if (gate.limits[a]?.read === 'off') return `Reading the project is off for ${nameOf(a)}`
  if (gate.limits[a]?.edit === 'off') return `Editing files is off for ${nameOf(a)}`
  return ''
}
export const halt = (r: Room, t: Task, why: string): Room =>
  addEvent(setTask(r, t.id, { st: 'stopped', last: why, log: [...t.log, [`Stopped: ${why}. Changes so far are kept.`, 'warn']] }), t.id, `${nameOf(t.agent)} stopped: ${why}`, 'amb')
const limitedOff = (gate: Gate, a: AgentId, cat: NeedCat) => cat !== 'folder' && gate.limits[a]?.[cat] === 'off'

export const depsDone = (r: Room, t: Task) => t.deps.every((d) => r.tasks.every((q) => q.id !== d || q.st === 'done'))
const dirOf = (projects: Record<string, Project>, r: Room, t: Task) => `${projects[r.project].dir}.worktrees/${t.branch.replace('agent/', '')}`

/** Runs or skips the step the task is asking about. */
function apply(projects: Record<string, Project>, r: Room, tid: string, yes: boolean, how: string): Room {
  const t = r.tasks.find((q) => q.id === tid)!
  const x = scriptFor(r.project, t).steps[t.i], need = x.need!, name = nameOf(t.agent)
  let out = setTask(r, tid, {
    st: 'working', i: t.i + 1, mins: t.mins + 2, last: x.op, denied: yes ? t.denied : [...t.denied, need.title],
    tests: yes && need.tests ? need.tests : t.tests, log: [...t.log, [how, yes ? 'ok' : 'err'], ...(yes ? need.yes : need.no)],
  })
  out = addEvent(out, tid, `${yes ? 'Allowed' : 'Not allowed'}: ${name} · ${need.title}`, yes ? 'ok' : 'amb')
  if (yes && need.tests) out = addEvent(out, tid, `${name} completed a test run`, need.tests.failed ? 'amb' : 'ok')
  return out
}

export type Advance = { room: Room; ask?: Need; finished?: boolean; conflicts?: RoomFile[] }

export function advance(projects: Record<string, Project>, r: Room, tid: string, gate: Gate): Advance {
  let t = r.tasks.find((q) => q.id === tid)!
  const name = nameOf(t.agent)
  if (r.phase !== 'running' || (t.st !== 'working' && !(t.st === 'queued' && depsDone(r, t)))) return { room: r }
  const why = blocked(gate, t.agent)
  if (why) return { room: halt(r, t, why) }
  if (t.st === 'queued') {
    const out = setTask(r, tid, { st: 'working', log: [...t.log, ['$ cd ' + dirOf(projects, r, t), 'dim'], ['Sample session. Output follows a prepared script.', 'dim'], ['› ' + (t.text || t.title), 'task']] })
    return { room: addEvent(out, tid, name + ' session started', 'ok') }
  }

  const waiting = r.shared.filter((n) => !n.got.includes(tid))
  if (waiting.length) {
    r = { ...r, shared: r.shared.map((n) => (n.got.includes(tid) ? n : { ...n, got: [...n.got, tid] })) }
    r = setTask(r, tid, { log: [...t.log, ...waiting.map((n): Line => ['received room instruction: ' + n.text, 'note'])] })
    for (let i = 0; i < waiting.length; i++) r = addEvent(r, tid, name + ' received a shared instruction')
    t = r.tasks.find((q) => q.id === tid)!
  }

  const script = scriptFor(r.project, t)
  const x = script.steps[t.i]
  if (!x) {
    r = setTask(r, tid, { st: 'done', last: 'Finished', log: [...t.log, ['', ''], ['Done. ' + script.summary, 'done']] })
    return { room: addEvent(r, tid, `${name} finished: ${t.title}`, 'ok'), finished: true }
  }
  if (x.need) {
    const cat = x.need.cat
    if (limitedOff(gate, t.agent, cat)) return { room: apply(projects, r, tid, false, `not available: ${name}’s access settings turn this off`) }
    if (t.grants[cat]) return { room: apply(projects, r, tid, true, 'allowed for this room by you') }
    r = setTask(r, tid, { st: 'waiting', last: 'Asks to ' + x.need.title, log: [...t.log, [`asks to ${x.need.title}: ${x.need.target}`, 'ask']] })
    return { room: addEvent(r, tid, `${name} requested permission to ${x.need.title}`, 'amb'), ask: x.need }
  }

  const before = filesOf(projects, r).filter((f) => f.conflict).map((f) => f.path)
  r = setTask(r, tid, { i: t.i + 1, mins: t.mins + 2, last: x.op, tests: x.tests ?? t.tests, log: [...t.log, ...x.say] })
  for (const f of x.files) r = addEvent(r, tid, name + { A: ' added ', M: ' changed ', D: ' deleted ' }[f.st] + f.path)
  if (!x.files.length) r = addEvent(r, tid, x.tests ? name + ' reported test results' : `${name}: ${x.op.toLowerCase()}`)
  const conflicts = filesOf(projects, r).filter((f) => f.conflict && !before.includes(f.path))
  for (const f of conflicts) r = addEvent(r, tid, 'Conflict detected in ' + f.path, 'amb')
  return { room: r, conflicts }
}

export function answer(projects: Record<string, Project>, r: Room, tid: string, v: 'deny' | 'once' | 'room', gate: Gate): Room {
  const t = r.tasks.find((q) => q.id === tid)
  const need = t && t.st === 'waiting' ? scriptFor(r.project, t).steps[t.i]?.need : undefined
  if (r.phase !== 'running' || !t || !need) return r
  const why = blocked(gate, t.agent)
  if (why) return halt(r, t, why)
  if (v !== 'deny' && limitedOff(gate, t.agent, need.cat)) return apply(projects, r, tid, false, `not available: ${nameOf(t.agent)}’s access settings turn this off`)
  const granted = v === 'room' ? setTask(r, tid, { grants: { ...t.grants, [need.cat]: true } }) : r
  return apply(projects, granted, tid, v !== 'deny', v === 'deny' ? 'denied by you' : v === 'room' ? 'allowed by you for this room' : 'allowed once by you')
}

/** Runs a room forward without timers: used to build the samples and scenes. `caps` limits the steps per task. */
export function run(projects: Record<string, Project>, r: Room, caps: Record<string, number>, answers: 'once' | null, gate: Gate): Room {
  const left = { ...caps }
  for (let guard = 0, moved = true; moved && guard < 200; guard++) {
    moved = false
    for (const id of r.tasks.map((t) => t.id)) {
      const t = r.tasks.find((q) => q.id === id)!
      const cap = left[id] ?? 99
      if (cap <= 0) continue
      if (t.st === 'waiting' && answers) r = answer(projects, r, id, answers, gate)
      else if (t.st === 'working' || (t.st === 'queued' && depsDone(r, t))) r = advance(projects, r, id, gate).room
      else continue
      left[id] = cap - 1
      moved = true
    }
  }
  return r
}

/* ---------- files, tests and the merge gate ---------- */

/** Files a task has proposed so far, rebuilt from how far it has got. */
export function taskFiles(project: string, t: Task) {
  const out = new Map(scriptFor(project, t).steps.slice(0, t.i).flatMap((x) => x.files).map((f) => [f.path, f]))
  return [...out.values()]
}

export function diffCount(a: string[] | null | undefined, b: string[] | null | undefined) {
  const x = a ?? [], y = b ?? [], n = x.length, m = y.length
  const d = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = x[i] === y[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1])
  return { add: m - d[0][0], del: n - d[0][0] }
}

export function filesOf(projects: Record<string, Project>, r: Room): RoomFile[] {
  const by: Record<string, RoomFile['props']> = {}
  for (const t of r.tasks) for (const f of taskFiles(r.project, t)) (by[f.path] ??= []).push({ tid: t.id, agent: t.agent, st: f.st, after: f.after })
  return Object.keys(by).sort().map((path) => {
    const props = by[path]
    const conflict = props.length > 1 && new Set(props.map((p) => JSON.stringify(p.after))).size > 1
    const base = props[0].st === 'A' ? null : (baseOf(r.project, path) ?? ['// base version (not part of this sample)'])
    const rev = r.review[path] ?? { state: 'none', pick: null, manual: null }
    const pickOk = rev.pick === 'manual' ? typeof rev.manual === 'string' : props.some((p) => p.tid === rev.pick)
    const chosen = conflict ? (pickOk ? rev.pick : null) : rev.pick === 'manual' && pickOk ? 'manual' : props[0].tid
    let state: ReviewState = rev.state
    if (conflict && !chosen && (state === 'none' || state === 'accepted' || state === 'open')) state = 'conflict'
    if (!conflict && (state === 'conflict' || state === 'open')) state = 'none'
    const result = chosen === 'manual' ? rev.manual!.split('\n') : chosen ? props.find((p) => p.tid === chosen)!.after : undefined
    const count = diffCount(base, chosen ? result : props[0].after)
    return { path, props, conflict, base, state, chosen, result, st: conflict ? 'C' : props[0].st, ...count }
  })
}

export type Check = { name: string; ok: boolean; by: string; out: string }
export type Tests = { passed: number; failed: number; skipped: number; list: Check[]; coverage: number | null }

/** A check of the selected files, worked out from their text. Nothing is executed. */
export function testsOf(r: Room, files: RoomFile[]): Tests {
  const sel = (path: string) => {
    const f = files.find((x) => x.path === path)
    return f && f.state === 'accepted' ? { lines: f.result, f } : { lines: baseOf(r.project, path), f: null }
  }
  const who = (f: RoomFile | null) => (!f ? 'Base branch' : f.chosen === 'manual' ? 'Your manual edit' : nameOf(f.props.find((p) => p.tid === f.chosen)!.agent))
  const list: Check[] = []
  const add = (name: string, ok: boolean, by: string, out: string) => list.push({ name, ok, by, out })
  if (r.project === 'devpulse') {
    const pulse = sel('src/api/pulse.ts'), ptest = sel('tests/pulse.test.ts'), etest = sel('tests/errors.test.ts'), cache = sel('src/api/cache.ts')
    const code = (pulse.lines ?? []).join('\n')
    const needs = /from ['"]\.\/cache['"]/.test(code), markers = /^(<{7}|>{7}|={7})/m.test(code)
    const builds = !(needs && !cache.lines) && !markers
    add('build · imports resolve', builds, builds ? 'All selected files' : who(pulse.f), builds ? '' : markers ? 'src/api/pulse.ts still contains conflict markers' : "Cannot find module './cache' imported by src/api/pulse.ts (src/api/cache.ts is not accepted)")
    add('types · keeps the pulse shape', true, 'Base branch', '')
    const urlOk = (ptest.lines ?? []).join('\n').includes('/v2/')
    add('pulse · requests the pulse', builds && urlOk, who(ptest.f), urlOk ? (builds ? '' : 'did not run: build failed') : 'expected "/v1/repos/r1/pulse", received "/v2/repos/r1/pulse"')
    if (etest.f) {
      const ok = builds && code.includes('res.ok')
      add('errors · rejects when the server returns an error', ok, who(ok ? etest.f : pulse.f), ok ? '' : `expected the promise to reject, it resolved with the error body. getPulse in ${pulse.f ? who(pulse.f) + '’s version' : 'the base version'} does not check res.ok`)
    }
    const ok = list.filter((x) => x.ok).length
    return { passed: 10 + ok, failed: list.length - ok, skipped: 1, list, coverage: 61 + (etest.f ? 9 : 0) + (ptest.f ? 2 : 0) }
  }
  add('project tests', true, files.some((f) => f.state === 'accepted') ? 'Accepted files' : 'Base branch', '')
  return { passed: r.project === 'moodmenu' ? 15 : 9, failed: 0, skipped: 0, list, coverage: null }
}

export type GateReason = 'working' | 'empty' | 'conflict' | 'incomplete' | 'nothing' | 'tests' | 'ready'
export function gateOf(r: Room, files: RoomFile[], tests: Tests): GateReason {
  if (r.tasks.some((t) => OPEN_STATES.includes(t.st))) return 'working'
  if (!files.length) return 'empty'
  if (files.some((f) => f.state === 'conflict')) return 'conflict'
  if (files.some((f) => f.state === 'none')) return 'incomplete'
  if (!files.some((f) => f.state === 'accepted')) return 'nothing'
  return tests.failed ? 'tests' : 'ready'
}

/** The word, and the token it is drawn with. Red only where something broke. */
export function statusOf(r: Room, files: RoomFile[]): [word: string, tone: string] {
  const t = r.tasks, has = (x: TaskState) => t.some((q) => q.st === x)
  if (r.phase === 'merged') return ['Completed', '--mint']
  if (r.phase === 'closed') return ['Closed', '--mu']
  if (r.phase === 'stopped') return ['Stopped', '--mu']
  if (!t.length) return ['Empty', '--mu']
  if (has('waiting')) return ['Approval required', '--amb']
  if (has('working')) return ['Working', '--mint']
  if (has('failed')) return ['Needs attention', '--red']
  if (has('paused')) return ['Paused', '--mu']
  if (t.every((q) => q.st === 'done')) return files.length ? ['Review required', '--amb'] : ['Finished', '--mint']
  return has('queued') ? ['Queued', '--mu'] : ['Stopped', '--mu']
}

export function reviewWord(r: Room, files: RoomFile[], gate: GateReason): string {
  if (r.phase === 'merged') return 'Merged'
  if (!files.length) return 'Nothing to review'
  return { working: 'Not ready', ready: 'Ready to merge', conflict: 'Conflict unresolved', tests: 'Tests failing', empty: 'Review required', incomplete: 'Review required', nothing: 'Review required' }[gate]
}

/** Only a room with something left to stop: a finished one stays up for review. */
export const canStop = (r: Room) => r.phase === 'running' && r.tasks.some((t) => OPEN_STATES.includes(t.st))

export function stopRoom(r: Room, why: string): Room {
  const tasks = r.tasks.map((t): Task => (OPEN_STATES.includes(t.st) ? { ...t, st: 'stopped', last: why, log: [...t.log, [`Stopped: ${why.toLowerCase()}. Changes so far are kept.`, 'warn']] } : t))
  return addEvent({ ...r, tasks, phase: 'stopped' }, '', why, 'amb')
}

/* ---------- samples ---------- */

const ALL: Gate = { limits: {}, ready: () => true, share: () => true }

export function sampleRooms(): Room[] {
  const P = projectsOf([])
  const make = (id: string, project: string, name: string, agents: AgentId[], more: Partial<Room>) => makeRoom(P, id, project, name, agents, more)
  let a = make('r1', 'devpulse', 'API v2', ['claude', 'codex', 'gemini'], { objective: 'Make the v2 pulse request fast, safe and tested.', started: 'Today 12:40', clock: 760, context: ['pulse-api-notes.md'], shared: [{ id: 'n1', text: 'All agents must preserve backward compatibility.', at: '12:40', got: [] }] })
  a = addEvent(run(P, a, {}, 'once', ALL), '', 'Review requested: all three tasks are finished', 'amb')
  let b = run(P, make('r2', 'moodmenu', 'Authentication', ['claude', 'codex'], { objective: 'Add sign-in sessions without storing passwords.', started: 'Wed 25 Nov 18:02', clock: 1082 }), {}, 'once', ALL)
  const review = Object.fromEntries(filesOf(P, b).map((f) => [f.path, { state: 'accepted' as const, pick: null, manual: null }]))
  b = addEvent({ ...b, review, phase: 'merged', merge: { stage: 'done', ack: false, ok: true, snapshot: 'pre-merge snapshot of main at 41d9a0b' } }, '', 'Merged 3 accepted files into main (simulated)', 'ok')
  const c = run(P, make('r3', 'parallel', 'Performance', ['claude'], { objective: 'Make long timelines feel instant.', started: 'Today 14:02', clock: 842 }), { t1: 3 }, null, ALL)
  const d = addEvent(room(P, 'r4', 'devpulse', 'Dependency tidy', { started: 'Today 09:15', clock: 555, objective: 'Not planned yet.' }), '', 'Room created')
  let e = run(P, make('r5', 'moodmenu', 'Offline menu', ['claude', 'gemini'], { objective: 'Show saved suggestions without a connection.', started: 'Tue 24 Nov 16:10', clock: 970 }), { t2: 2 }, 'once', ALL)
  e = setTask(e, 't2', { st: 'failed', error: 'The agent’s process ended before it wrote a result (sample failure).', last: 'Failed' })
  e = addEvent(e, 't2', 'Gemini CLI failed: its process ended unexpectedly', 'err')
  return [a, c, e, d, b]
}

export const initialRooms = (): RoomsData => ({ rooms: sampleRooms(), projects: [], seq: 6, view: 'list', sel: null, tab: 'overview', draft: null })

/* ---------- setup ---------- */

function slot(project: string, agent: AgentId, key: string, used: AgentId[] = []): Slot {
  const d = defaultsFor(project, agent)
  const first = !used.includes(agent)
  return { key, agent, title: first ? d.title : '', text: first ? d.text : '', priority: 'Normal', expect: d.expect, files: first ? d.files : '', context: [], deps: [], branch: first ? d.branch : '' }
}
export const branchOf = (s: Slot) => s.branch || `agent/${s.agent}-${slug(s.title || s.key)}`

const OBJECTIVE = 'Cache the pulse request, review it and cover it with tests.'
const agentsFor = (project: string): AgentId[] => (project === 'devpulse' ? ['claude', 'codex', 'gemini'] : project === 'moodmenu' ? ['claude', 'codex'] : ['claude'])

export function newDraft(project = 'devpulse'): Draft {
  const dev = project === 'devpulse'
  return { step: 1, project, newName: '', name: dev ? 'API improvement' : '', desc: '', objective: dev ? OBJECTIVE : '', agents: agentsFor(project).map((a, i) => slot(project, a, 'a' + (i + 1))), seq: 4, err: '' }
}

export function switchProject(d: Draft, project: string, projects: Record<string, Project>): Draft {
  if (project === d.project) return { ...d, err: '' }
  const agents = agentsFor(project).map((a, i) => {
    const s = slot(project, a, 'a' + (i + 1))
    return s.title ? s : { ...s, title: 'Explore ' + projects[project].name, text: 'Read the project and write down what you find.' }
  })
  return { ...newDraft(project), step: d.step, name: project === 'devpulse' ? 'API improvement' : 'First room', agents }
}

export function createProject(data: RoomsData, d: Draft): { data: RoomsData; draft: Draft } | { error: string } {
  const name = d.newName.trim()
  if (!name) return { error: 'Type a project name first.' }
  if (looksSecret(name)) return { error: SECRET }
  const path = slug(name), id = 'p-' + path
  const all = projectsOf(data.projects)
  if (all[id] || Object.values(all).some((p) => p.name.toLowerCase() === name.toLowerCase())) return { error: 'A project with that name already exists.' }
  const project: Project = { id, name, dir: '~/Projects/' + path, branch: 'main', head: '0000001', space: '', note: 'New sample project (nothing created on disk)', tree: ['README.md'] }
  const agents: Slot[] = [{ key: 'a1', agent: 'claude', title: 'Plan the first version', text: 'Write a short plan for the first version.', priority: 'Normal', expect: 'A written plan', files: 'README.md', context: [], deps: [], branch: '' }]
  return { data: { ...data, projects: [...data.projects, project] }, draft: { ...d, project: id, newName: '', name: 'First room', desc: '', objective: '', agents, seq: 2, err: '' } }
}

export function addSlot(d: Draft, agent: AgentId): Draft {
  if (d.agents.length >= 5) return { ...d, err: 'Five agents is the limit in this prototype.' }
  const key = 'a' + d.seq
  const s = slot(d.project, agent, key, d.agents.map((g) => g.agent))
  const added = s.title ? s : { ...s, title: `Second look (${nameOf(agent)} ${d.seq})`, text: 'Describe what this session should do.' }
  return { ...d, agents: [...d.agents, added], seq: d.seq + 1, err: '' }
}
export const removeSlot = (d: Draft, key: string): Draft => ({ ...d, err: '', agents: d.agents.filter((g) => g.key !== key).map((g) => ({ ...g, deps: g.deps.filter((k) => k !== key) })) })
export const patchSlot = (d: Draft, key: string, patch: Partial<Slot>): Draft => ({
  ...d, err: '', agents: d.agents.map((g) => (g.key !== key ? g : { ...g, ...patch, branch: patch.branch ?? (patch.title !== undefined && patch.title !== g.title ? '' : g.branch) })),
})

/** True when `key` can be reached from `from` by following prerequisites. */
export function reaches(agents: Pick<Slot, 'key' | 'deps'>[], from: string, key: string, seen = new Set<string>()): boolean {
  if (from === key) return true
  if (seen.has(from)) return false
  seen.add(from)
  return (agents.find((g) => g.key === from)?.deps ?? []).some((next) => reaches(agents, next, key, seen))
}
export const CYCLE = 'That would make the tasks wait for each other.'
export function toggleDep(d: Draft, key: string, dep: string): Draft {
  const s = d.agents.find((g) => g.key === key)!
  const has = s.deps.includes(dep)
  if (!has && reaches(d.agents, dep, key)) return { ...d, err: CYCLE }
  return patchSlot(d, key, { deps: has ? s.deps.filter((k) => k !== dep) : [...s.deps, dep] })
}

export const SECRET = 'Leave keys and passwords out of names, descriptions and tasks.'
const draftTexts = (d: Draft): [step: number, text: string][] => [
  [1, d.newName], [2, d.name], [2, d.desc], [2, d.objective],
  ...d.agents.flatMap((g): [number, string][] => [[4, g.title], [4, g.text], [4, g.expect], [4, g.files], [4, g.branch]]),
]

export function startDraft(data: RoomsData, d: Draft, gate: Gate): { data: RoomsData; room: Room } | { error: string; step: number } {
  const fail = (error: string, step: number) => ({ error, step })
  const name = d.name.trim()
  if (!name) return fail('Give the room a name.', 2)
  const secret = draftTexts(d).find(([, text]) => looksSecret(text))
  if (secret) return fail(SECRET, secret[0])
  for (const g of d.agents) {
    const who = nameOf(g.agent)
    if (!gate.ready(g.agent)) return fail(`${who} is not connected. Connect it, or remove it from the room.`, 3)
    if (!gate.share(g.agent)) return fail(`Sending content to ${AGENTS[g.agent].by} is off. Turn it on in Agent Hub, or remove ${who}.`, 3)
    if (!g.title.trim() || !g.text.trim()) return fail(`Every task needs a title and instructions: check ${who}.`, 4)
  }
  if (new Set(d.agents.map(branchOf)).size !== d.agents.length) return fail('Two tasks would use the same working copy name. Change one of the titles.', 4)
  if (d.agents.some((g) => g.deps.some((dep) => reaches(d.agents, dep, g.key)))) return fail(CYCLE, 4)

  const projects = projectsOf(data.projects)
  const used: string[] = []
  const ids = new Map(d.agents.map((g, i) => [g.key, 't' + (i + 1)]))
  const tasks = d.agents.map((g) => {
    const kind = kindFor(d.project, g.agent, used)
    used.push(kind)
    return task(ids.get(g.key)!, g.agent, { title: g.title.trim(), text: g.text.trim(), priority: g.priority, expect: g.expect, files: g.files, context: g.context, kind, branch: branchOf(g), deps: g.deps.flatMap((k) => ids.get(k) ?? []) })
  })
  const base = room(projects, 'r' + data.seq, d.project, name, { desc: d.desc.trim(), objective: d.objective.trim(), context: [...new Set(tasks.flatMap((t) => t.context))] })
  const made = withTasks(base, tasks)
  return { room: made, data: { ...data, rooms: [made, ...data.rooms], seq: data.seq + 1, sel: made.id, view: 'room', tab: 'overview', draft: null } }
}

/* ---------- storage ---------- */

// A secret typed into the setup form but not yet refused must not reach storage.
const safe = (text: string) => (looksSecret(text) ? '' : text)
const safeDraft = (d: Draft | null): Draft | null => d && {
  ...d, newName: safe(d.newName), name: safe(d.name), desc: safe(d.desc), objective: safe(d.objective),
  agents: d.agents.map((g) => ({ ...g, title: safe(g.title), text: safe(g.text), expect: safe(g.expect), files: safe(g.files), branch: safe(g.branch) })),
}

export function serializeRooms({ rooms, projects, seq, view, sel, tab, draft }: RoomsData): string {
  return JSON.stringify({ v: 1, rooms, projects, seq, view, sel, tab, draft: safeDraft(draft) })
}

const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string')
const list = (v: unknown, ok: (o: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every((x) => ok(obj(x)))
const has = (o: Record<string, unknown>, keys: string, type: 'string' | 'number' | 'boolean') => keys.split(' ').every((k) => typeof o[k] === type)
const oneOf = (values: readonly string[], v: unknown) => values.includes(v as string)
const agentIds = AGENT_IDS.filter((a) => a !== 'agy')

const isTask = (t: Record<string, unknown>) =>
  has(t, 'id title text priority expect files kind branch last error', 'string') && has(t, 'i mins', 'number') && oneOf(agentIds, t.agent) && oneOf(TASK_STATES, t.st) &&
  strings(t.context) && strings(t.deps) && strings(t.denied) && typeof t.grants === 'object' && t.grants !== null &&
  Array.isArray(t.log) && t.log.every(strings) && (t.tests === null || (has(obj(t.tests), 'by', 'string') && has(obj(t.tests), 'passed failed skipped', 'number') && strings(obj(t.tests).out)))
const isRoom = (projects: Record<string, Project>) => (r: Record<string, unknown>) =>
  has(r, 'id project name desc objective branch started last', 'string') && has(r, 'clock seq', 'number') && typeof r.saved === 'boolean' &&
  Object.hasOwn(projects, str(r.project)) && oneOf(PHASES, r.phase) && (r.live === undefined || typeof r.live === 'boolean') && list(r.tasks, isTask) && strings(r.context) &&
  list(r.events, (e) => has(e, 'at tid text tone', 'string') && typeof e.n === 'number') &&
  list(r.shared, (n) => has(n, 'id text at', 'string') && strings(n.got)) &&
  typeof r.review === 'object' && r.review !== null &&
  Object.values(r.review).every((x) => { const v = obj(x); return oneOf(REVIEW_STATES, v.state) && (v.pick === null || typeof v.pick === 'string') && (v.manual === null || typeof v.manual === 'string') }) &&
  (r.closed === undefined || typeof r.closed === 'boolean') && (obj(r.merge).fail === undefined || typeof obj(r.merge).fail === 'boolean') &&
  oneOf(STAGES, obj(r.merge).stage) && has(obj(r.merge), 'ack ok', 'boolean') && has(obj(r.merge), 'snapshot', 'string')
const isProject = (p: Record<string, unknown>) => has(p, 'id name dir branch head note', 'string') && oneOf(['dev', ''], p.space) && strings(p.tree)
const isSlot = (g: Record<string, unknown>) => has(g, 'key title text priority expect files branch', 'string') && oneOf(agentIds, g.agent) && strings(g.context) && strings(g.deps)

const unique = (ids: string[]) => new Set(ids).size === ids.length
/** The next free number after ids like r3 or a3: a stored counter must never hand out one that exists. */
export const after = (ids: string[], seq: number) => Math.max(Math.trunc(seq) || 1, ...ids.map((id) => Number(/\d+$/.exec(id)?.[0] ?? 0) + 1))
// Screens read the script step behind a waiting task, so there has to be one.
const answerable = (r: Room) => r.tasks.every((t) => t.st !== 'waiting' || !!scriptFor(r.project, t).steps[t.i]?.need)

/** Null for anything that is not exactly what serializeRooms writes: the samples come back instead. */
export function parseRooms(text: string | null): RoomsData | null {
  let raw: Record<string, unknown>
  try {
    raw = obj(JSON.parse(text ?? 'null'))
  } catch {
    return null
  }
  if (raw.v !== 1 || typeof raw.seq !== 'number' || !list(raw.projects, isProject)) return null
  const projects = raw.projects as Project[]
  const all = projectsOf(projects)
  if (!list(raw.rooms, isRoom(all))) return null
  const stored = raw.rooms as Room[]
  if (!unique(stored.map((r) => r.id)) || !stored.every((r) => unique(r.tasks.map((t) => t.id)) && answerable(r))) return null
  // A merge cut off by a reload goes back to its preview, to be confirmed again.
  // No timer survives a reload, so a room that was running is stopped; samples that never ran stay as they are.
  const rooms = stored.map((r): Room => {
    const n: Room = r.merge.stage === 'merging' ? { ...r, merge: { ...r.merge, stage: 'preview', ok: false } } : r
    return n.live && canStop(n) ? stopRoom(n, 'Stopped when the desktop session ended') : n
  })
  const d = obj(raw.draft)
  const valid = raw.draft && has(d, 'project newName name desc objective err', 'string') && has(d, 'step seq', 'number') && [1, 2, 3, 4, 5, 6].includes(d.step as number) &&
    Object.hasOwn(all, str(d.project)) && list(d.agents, isSlot) && unique((d.agents as Slot[]).map((g) => g.key))
  const draft = valid ? { ...(raw.draft as Draft), seq: after((d.agents as Slot[]).map((g) => g.key), d.seq as number) } : null
  const sel = rooms.some((r) => r.id === raw.sel) ? (raw.sel as string) : null
  let view = pick(['list', 'setup', 'room'] as const, raw.view, 'list' as const)
  if ((view === 'room' && !sel) || (view === 'setup' && !draft)) view = 'list'
  return { rooms, projects, seq: after(rooms.map((r) => r.id), raw.seq), view, sel, tab: str(raw.tab) || 'overview', draft }
}

/** The gate built from the person's agent settings. */
export const gateFrom = (a: Pick<AgentData, 'st' | 'share' | 'limits'>): Gate => ({ limits: a.limits, ready: (id) => a.st[id] === 'ready', share: (id) => a.share[id] })
