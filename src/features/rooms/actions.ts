// What the person can do to a room's tasks, ported from design/source Desktop.dc.html (rmAct). Pure.
// A refusal is { error }; an action that does not apply returns the same room.
import { looksSecret, type AgentId } from '../agents/engine'
import { AGENTS } from '../agents/fixtures'
import { addEvent, after, nameOf, OPEN_STATES, reaches, SECRET, setTask, task, taskFiles, CYCLE, type Gate, type Project, type Room, type Task, type TaskState } from './engine'
import { kindFor, slug } from './scripts'

export type Out = Room | { error: string }
export type TaskEdit = { title: string; text: string; expect: string; priority: string }
export type NewTask = { agent: AgentId; title: string; text: string; priority: string; deps: string[] }

const locked = (r: Room) => r.phase === 'merged' || r.phase === 'closed'
const NO_MERGE: Room['merge'] = { stage: 'none', ack: false, ok: false, snapshot: '' }
const NEEDS_TEXT = 'A task needs a title and instructions.'

/** The task, when the room is open and the task is in one of the states. */
const at = (r: Room, tid: string, states?: readonly TaskState[]): Task | undefined =>
  locked(r) ? undefined : r.tasks.find((t) => t.id === tid && (!states || states.includes(t.st)))

export function pause(r: Room, tid: string): Room {
  const t = at(r, tid, ['working', 'waiting', 'queued'])
  if (!t) return r
  return addEvent(setTask(r, tid, { st: 'paused', log: [...t.log, ['Paused by you.', 'warn']] }), tid, 'You paused ' + nameOf(t.agent))
}

export function resume(r: Room, tid: string): Room {
  const t = at(r, tid, ['paused'])
  if (!t) return r
  const started = t.i > 0 || t.log.some(([line]) => line.startsWith('$ cd '))
  return { ...addEvent(setTask(r, tid, { st: started ? 'working' : 'queued' }), tid, 'You resumed ' + nameOf(t.agent)), phase: 'running' }
}

export function stopTask(r: Room, tid: string): Room {
  const t = at(r, tid, OPEN_STATES)
  if (!t) return r
  return addEvent(setTask(r, tid, { st: 'stopped', last: 'Stopped by you', log: [...t.log, ['Stopped by you. Changes so far are kept.', 'warn']] }), tid, 'You stopped ' + nameOf(t.agent), 'amb')
}

export function failTask(r: Room, tid: string): Room {
  const t = at(r, tid, ['working', 'waiting'])
  if (!t) return r
  const out = setTask(r, tid, { st: 'failed', error: 'The agent’s process ended before it wrote a result (simulated failure).', last: 'Failed', log: [...t.log, ['Failed: the process ended unexpectedly (simulated).', 'err']] })
  return addEvent(out, tid, `${nameOf(t.agent)} failed: its process ended unexpectedly`, 'err')
}

/** Decisions about a task's files go when its work is thrown away; the rest stay. */
function without(r: Room, t: Task): Room {
  const review = { ...r.review }
  for (const f of taskFiles(r.project, t)) delete review[f.path]
  const shared = r.shared.map((n) => ({ ...n, got: n.got.filter((id) => id !== t.id) })) // the new session has not seen it
  return { ...r, review, shared, merge: NO_MERGE }
}
const FRESH = { i: 0, denied: [], log: [], tests: null, mins: 0, error: '' } satisfies Partial<Task>

const unusable = (gate: Gate, a: AgentId) => !gate.ready(a) || !gate.share(a)
const notAllowed = (a: AgentId) => `${nameOf(a)} is not connected and allowed to receive content.`

export function retry(projects: Record<string, Project>, r: Room, tid: string, gate: Gate): Out {
  const t = at(r, tid)
  if (!t || !projects[r.project]) return r
  if (!gate.ready(t.agent)) return { error: `${nameOf(t.agent)} is not connected. Connect it in Agent Hub, or reassign the task.` }
  if (!gate.share(t.agent)) return { error: `Sending content to ${AGENTS[t.agent].by} is off. Turn it on in Agent Hub, or reassign the task.` }
  const out = setTask(without(r, t), tid, { ...FRESH, st: 'queued', last: 'Queued again' })
  return addEvent({ ...out, phase: 'running' }, tid, `You restarted ${nameOf(t.agent)}’s task`)
}

export function resumeRoom(r: Room): Room {
  return r.phase === 'stopped' ? { ...addEvent(r, '', 'Room reopened'), phase: 'running' } : r
}

export function editTask(r: Room, tid: string, v: TaskEdit): Out {
  const t = at(r, tid)
  if (!t) return r
  const title = v.title.trim(), text = v.text.trim()
  if (!title || !text) return { error: NEEDS_TEXT }
  if ([title, text, v.expect].some(looksSecret)) return { error: SECRET }
  return addEvent(setTask(r, tid, { title, text, priority: v.priority, expect: v.expect }), tid, `You edited ${nameOf(t.agent)}’s instructions`)
}

/** A branch no other task is using. */
function branchFor(r: Room, agent: AgentId, title: string, tid: string) {
  const base = `agent/${agent}-${slug(title)}`
  return r.tasks.some((x) => x.id !== tid && x.branch === base) ? `${base}-${tid}` : base
}

export function reassign(projects: Record<string, Project>, r: Room, tid: string, agent: AgentId, gate: Gate): Out {
  const t = at(r, tid)
  if (!t || !projects[r.project] || t.agent === agent) return r
  if (t.st === 'working' || t.st === 'waiting') return { error: 'Pause or stop the task before giving it to another agent.' }
  if (unusable(gate, agent)) return { error: notAllowed(agent) }
  const out = setTask(without(r, t), tid, { ...FRESH, agent, branch: branchFor(r, agent, t.title, tid), st: t.st === 'queued' ? 'queued' : 'paused', grants: {}, last: 'Reassigned' })
  return addEvent(out, tid, `${t.title} reassigned to ${nameOf(agent)}`)
}

export function toggleTaskDep(r: Room, tid: string, dep: string): Out {
  const t = at(r, tid)
  if (!t) return r
  const had = t.deps.includes(dep)
  if (!had && ['working', 'waiting', 'done'].includes(t.st)) return { error: 'This task has already started. Pause it or retry it before adding a prerequisite.' }
  if (!had && reaches(r.tasks.map((x) => ({ key: x.id, deps: x.deps })), dep, tid)) return { error: CYCLE }
  const out = setTask(r, tid, { deps: had ? t.deps.filter((x) => x !== dep) : [...t.deps, dep] })
  return addEvent(out, tid, `${had ? 'Removed' : 'Added'} a prerequisite for ${nameOf(t.agent)}`)
}

export function addTask(r: Room, v: NewTask, gate: Gate): Out {
  if (locked(r)) return r
  const title = v.title.trim(), text = v.text.trim()
  if (!title || !text) return { error: NEEDS_TEXT }
  if (looksSecret(title) || looksSecret(text)) return { error: SECRET }
  if (unusable(gate, v.agent)) return { error: notAllowed(v.agent) }
  if (r.tasks.length >= 5) return { error: 'Five tasks is the limit in this prototype.' }
  const n = after(r.tasks.map((t) => t.id), r.seq), id = 't' + n
  const made = task(id, v.agent, { title, text, priority: v.priority, expect: 'A written result', kind: kindFor(r.project, v.agent, r.tasks.map((t) => t.kind)), branch: branchFor(r, v.agent, title, id), deps: v.deps.filter((d) => r.tasks.some((t) => t.id === d)) })
  return addEvent({ ...r, tasks: [...r.tasks, made], seq: n + 1, phase: 'running', merge: NO_MERGE }, id, `${nameOf(v.agent)} assigned: ${title}`)
}

export function shareNote(r: Room, value: string): Out {
  const text = value.trim()
  if (locked(r) || !text) return r
  if (looksSecret(text)) return { error: SECRET }
  const hhmm = r.last
  return addEvent({ ...r, shared: [...r.shared, { id: 'n' + (r.shared.length + 1), text: text.slice(0, 140), at: hhmm, got: [] }] }, '', 'You added a shared instruction')
}

export function message(r: Room, tid: string, value: string): Out {
  const t = at(r, tid, OPEN_STATES), text = value.trim()
  if (!t || !text) return r
  if (looksSecret(text)) return { error: SECRET }
  const out = setTask(r, tid, { log: [...t.log, ['you   ' + text.slice(0, 160), 'task'], ['message noted. The prepared script continues.', 'dim']] })
  return addEvent(out, tid, 'You sent a message to ' + nameOf(t.agent))
}
