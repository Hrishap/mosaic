import { create, type StoreApi, type UseBoundStore } from 'zustand'
import type { Scheduler } from '../../sim/scheduler'
import { appScheduler, useShell } from '../../store/shell'
import { looksSecret, type AgentId } from '../agents/engine'
import { AGENTS } from '../agents/fixtures'
import { useAgents } from '../agents/store'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import type { Dest } from '../notify/engine'
import { useSession } from '../session/store'
import * as actions from './actions'
import * as rev from './review'
import * as engine from './engine'
import { initialRooms, newDraft, projectsOf, type Draft, type Room, type RoomsData } from './engine'
import { scriptFor } from './scripts'

const KEY = 'mosaic.rooms.v1'
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type SessionView = 'output' | 'changes' | 'tests'
type Acts = {
  pause: [tid: string]; resume: [tid: string]; stopTask: [tid: string]; failTask: [tid: string]; retry: [tid: string]; resumeRoom: []
  editTask: [tid: string, fields: actions.TaskEdit]; reassign: [tid: string, agent: AgentId]; toggleTaskDep: [tid: string, dep: string]
  addTask: [task: actions.NewTask]; shareNote: [text: string]; message: [tid: string, text: string]
}
/** Not saved: what is open inside the room right now. */
type Rev = {
  verdict: [path: string, state: 'accepted' | 'rejected' | 'changes' | 'none']; pick: [path: string, pick: string | null]; saveManual: [path: string, text: string]
  acceptRest: []; risk: []; preview: []; confirmBox: []; back: []; merge: [fail?: boolean]; undoMerge: []; saveSummary: []; closeRoom: []
}
type Ui = { asking: { rid: string; tid: string } | null; ses: { tid: string; view: SessionView; file?: string } | null; err: string; msg: string; file: string | null; manual: string | null }
export type RoomFilter = 'all' | 'active' | 'done' | 'saved' | 'history'
export type RoomState = RoomsData & Ui & { filter: RoomFilter; settings: boolean; persist: boolean }
type Actions = {
  load(scene: string | null): void
  show(): void
  list(): void
  open(id: string, at?: { tab?: string; task?: string; file?: string }): void
  openSession(tid: string, view?: SessionView, file?: string): void
  closeSession(): void
  play(): void
  ask(rid: string, tid: string): void
  decide(v: 'deny' | 'once' | 'room' | 'later'): void
  act<K extends keyof Acts>(name: K, ...args: Acts[K]): boolean
  review<K extends keyof Rev>(name: K, ...args: Rev[K]): boolean
  openFile(path: string | null): void
  idle(): void
  revoked(rooms: Room[]): void
  setTab(tab: string): void
  setFilter(filter: RoomFilter): void
  toggleSettings(): void
  create(project?: string): void
  cancel(): void
  edit(change: (d: Draft) => Draft): void
  newProject(): void
  start(): void
  empty(): void
  stop(): void
  rename(name: string): boolean
  remove(): void
  visit(): void
  leave(): void
  reset(): void
}

const VIEW = { filter: 'all' as const, settings: false, asking: null, ses: null, err: '', msg: '', file: null, manual: null }
/** A merge that was under way goes back to its preview: nothing finishes it once its timer is gone. */
const unmerge = (rooms: Room[]) => rooms.map((r) => (r.merge.stage === 'merging' ? { ...r, merge: { ...r.merge, stage: 'preview' as const, ok: false } } : r))
const dataOf = ({ rooms, projects, seq, view, sel, tab, draft }: RoomsData): RoomsData => ({ rooms, projects, seq, view, sel, tab, draft })
const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }

function sceneState(scene: string): Partial<RoomState> {
  if (scene === 'rooms') return { view: 'list' }
  if (scene === 'roomsetup') return { view: 'setup', draft: { ...newDraft(), step: 4 } }
  if (scene === 'roomempty') return { view: 'room', sel: 'r4' }
  if (scene === 'roomcopies') return { view: 'room', sel: 'r1', tab: 'copies' }
  if (scene === 'review' || scene === 'roomconflict' || scene === 'roomtests' || scene === 'roommerge' || scene === 'roomsummary') return reviewScene(scene)
  if (scene !== 'room' && scene !== 'roomdesk' && scene !== 'roomtracks' && scene !== 'roomtasks' && scene !== 'approval') return {}
  const tab = scene === 'roomtracks' ? 'tracks' : scene === 'roomtasks' ? 'tasks' : 'overview'
  return { view: 'room', sel: 'r6', tab, seq: 7, rooms: [sceneRoom(scene), ...initialRooms().rooms], asking: scene === 'approval' ? { rid: 'r6', tid: 't1' } : null }
}

/** The review and merge scenes (rmScene): r1 with its decisions already made, or the merged r2. */
function reviewScene(scene: string): Partial<RoomState> {
  const base = initialRooms(), projects = projectsOf([])
  if (scene === 'roomsummary') return { ...base, view: 'room', sel: 'r2', tab: 'merge' }
  const r1 = base.rooms.find((r) => r.id === 'r1')!
  const all = (pick: string): Room['review'] => Object.fromEntries(engine.filesOf(projects, r1).map((f) => [f.path, { state: f.path === 'src/api/legacyScore.ts' ? 'rejected' as const : 'accepted' as const, pick: f.path === 'src/api/pulse.ts' ? pick : null, manual: null }]))
  const put1 = (more: Partial<Room>) => ({ ...base, rooms: base.rooms.map((r) => (r.id === 'r1' ? { ...r, ...more } : r)) })
  const at = { view: 'room' as const, sel: 'r1' }
  if (scene === 'review') return { ...put1({ review: { 'src/api/cache.ts': { state: 'accepted', pick: null, manual: null } } }), ...at, tab: 'review', file: 'src/api/cache.ts' }
  if (scene === 'roomconflict') return { ...base, ...at, tab: 'review', file: 'src/api/pulse.ts' }
  if (scene === 'roomtests') return { ...put1({ review: all('t1') }), ...at, tab: 'tests' }
  return { ...put1({ review: all('t2'), merge: { stage: 'preview', ack: false, ok: false, snapshot: '' } }), ...at, tab: 'merge' }
}

/** The room the live-room scenes show, part way through (rmScene). It is not live, so nothing times it. */
function sceneRoom(scene: string): Room {
  const projects = projectsOf([])
  const gate: engine.Gate = { limits: {}, ready: () => true, share: () => true }
  const make = () => engine.makeRoom(projects, 'r6', 'devpulse', 'API improvement', ['claude', 'codex', 'gemini'], {
    objective: 'Cache the pulse request, review it and cover it with tests.', started: 'Today 14:20', context: ['pulse-api-notes.md'],
    shared: [{ id: 'n1', text: 'All agents must preserve backward compatibility.', at: '14:20', got: [] }],
  })
  if (scene === 'room' || scene === 'roomdesk' || scene === 'roomtracks') return engine.run(projects, engine.run(projects, make(), { t1: 4, t2: 2, t3: 4 }, null, gate), { t2: 3, t1: 0, t3: 0 }, 'once', gate)
  return engine.run(projects, make(), { t1: 5, t2: 4, t3: 4 }, scene === 'approval' ? null : 'once', gate)
}

/** `visiting` and `onDesktop` are read at call time so tests can pass their own. */
export function createRoomStore(
  scheduler: Scheduler,
  storage?: Storage_,
  deps = { visiting: () => !!useSession.getState().mode, onDesktop: () => useSession.getState().phase === 'desktop' },
) {
  const timers = new Map<string, number>() // one pending step per running task
  const halt = (key: string) => { const t = timers.get(key); if (t !== undefined) scheduler.cancel(t); timers.delete(key) }
  const stopAll = () => [...timers.keys()].forEach(halt)
  let saved = ''
  let own: RoomsData | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return engine.parseRooms(storage?.getItem(KEY) ?? null) } catch { return null } }

  // Taking an agent's access away stops the tasks that are waiting on an answer at once.
  // Subscribed on first use: this store is created before the agents store in the import cycle through the session.
  let watching = false
  const watch = () => {
    if (watching) return
    watching = true
    useAgents.subscribe((a, prev) => {
      if (a.st === prev.st && a.share === prev.share && a.limits === prev.limits) return
      const gate = engine.gateFrom(a)
      const rooms = store.getState().rooms
      const next = rooms.map((r) =>
        r.phase !== 'running' ? r : r.tasks.reduce((acc, t) => {
          const why = t.st === 'waiting' ? engine.blocked(gate, t.agent) : ''
          return why ? engine.halt(acc, t, why) : acc
        }, r))
      if (next.some((r, i) => r !== rooms[i])) store.getState().revoked(next)
    })
  }
  const store: UseBoundStore<StoreApi<RoomState & Actions>> = create<RoomState & Actions>()((set, get) => {
    const put = (p: Partial<RoomState>) => {
      set(p)
      if (!get().persist || own || deps.visiting() || !storage) return
      const text = engine.serializeRooms(get())
      if (text === saved) return
      try { storage.setItem(KEY, text); saved = text } catch { /* storage blocked: it still works for this session */ }
    }
    const current = () => get().rooms.find((r) => r.id === get().sel)
    const swap = (n: Room) => get().rooms.map((r) => (r.id === n.id ? n : r))
    const record = (title: string, r: Room, before: string, after: string, why = 'Agent Rooms is simulated: no file, branch or process on this computer changed.') =>
      useHistory.getState().record({ cat: 'Agent', title, detail: `${projectsOf(get().projects)[r.project].name} · ${r.name}`, before, after, can: false, why })
    const gate = () => engine.gateFrom(useAgents.getState())
    const find = (rid: string | null) => get().rooms.find((r) => r.id === rid)
    const taskOf = (rid: string, tid: string) => find(rid)?.tasks.find((t) => t.id === tid)
    const tell = (r: Room, type: 'approval' | 'task' | 'warning' | 'success', title: string, body: string, dest: Omit<Dest, 'app' | 'room'>) =>
      void useNotify.getState().deliver({ app: 'agent', type, priority: type === 'task' || type === 'success' ? 'normal' : 'important', title, body, detail: `${projectsOf(get().projects)[r.project].name} · ${r.name} · simulated`, action: type === 'approval' ? 'Review request' : 'Open room', dest: { app: 'room', room: r.id, ...dest } })
    /** Resolves every approval notification whose task is no longer waiting. */
    const settle = (word: string) => {
      for (const n of useNotify.getState().list) {
        const { app, room, task } = n.dest
        if (app === 'room' && n.type === 'approval' && !n.resolved && taskOf(room!, task!)?.st !== 'waiting') useNotify.getState().resolve(n.id, word)
      }
    }
    /** Keeps exactly one timer for each task of a live room that has a step due. */
    const kick = () => {
      watch()
      const due = new Map<string, [rid: string, tid: string, ms: number]>()
      for (const r of get().rooms) {
        if (!r.live || r.phase !== 'running') continue
        for (const t of r.tasks)
          if (t.st === 'working' || (t.st === 'queued' && engine.depsDone(r, t))) due.set(`${r.id}/${t.id}`, [r.id, t.id, t.st === 'queued' ? 700 : 2300 + 350 * (Number(t.id.slice(1)) % 3)])
      }
      for (const key of timers.keys()) if (!due.has(key) && !key.startsWith('merge/')) halt(key)
      for (const [key, [rid, tid, ms]] of due) if (!timers.has(key)) timers.set(key, scheduler.after(ms, () => { timers.delete(key); step(rid, tid) }))
    }
    const step = (rid: string, tid: string) => {
      const before = find(rid)
      if (!before?.live || before.phase !== 'running') return
      const projects = projectsOf(get().projects)
      const out = engine.advance(projects, before, tid, gate())
      if (out.room === before) return
      const allDone = !!out.finished && out.room.tasks.every((t) => t.st === 'done')
      const r = allDone ? engine.addEvent(out.room, '', 'Review requested: every task is finished', 'amb') : out.room
      put({ rooms: swap(r) })
      const t = r.tasks.find((q) => q.id === tid)!, who = AGENTS[t.agent].name
      if (out.ask) tell(r, 'approval', `${who} is waiting for your approval`, `It asks to ${out.ask.title}: ${out.ask.target}`, { task: tid })
      for (const f of out.conflicts ?? []) tell(r, 'warning', 'Conflict in ' + f.path, f.props.map((p) => AGENTS[p.agent].name).join(' and ') + ' changed it differently.', { file: f.path })
      if (out.finished) {
        record(who + ' finished a room task', r, 'Working', 'Completed (simulated)')
        tell(r, 'task', allDone ? 'Room ready for review' : who + ' finished its task', allDone ? r.name + ': every task is finished.' : t.title, allDone ? { tab: 'review' } : { task: tid })
      }
      kick()
    }
    /** A room that was running cannot go on once the desktop session ends. */
    const ended = (r: Room) => (r.live && engine.canStop(r) ? engine.stopRoom(r, 'Stopped when the desktop session ended') : r)

    return {
      ...(stored() ?? initialRooms()), ...VIEW, persist: true,
      load(scene) {
        if (!scene) {
          stopAll()
          set({ rooms: unmerge(get().rooms) })
          return settle('Stopped') // a request from before the reload can no longer be answered
        }
        stopAll()
        set({ ...initialRooms(), ...VIEW, ...sceneState(scene), persist: false })
      },
      show: () => useShell.getState().open('room'),
      list: () => put({ view: 'list', settings: false, ses: null }),
      cancel: () => put({ view: 'list', draft: null }),
      open(id, at) {
        const r = find(id)
        if (!r) put({ view: 'list', settings: false, ses: null })
        else {
          const tab = at?.tab ?? (r.phase === 'merged' || r.phase === 'closed' ? 'merge' : 'overview')
          // Opening a room is what starts a sample running.
          put({ rooms: r.phase === 'running' ? swap({ ...r, live: true }) : get().rooms, view: 'room', sel: id, tab, settings: false, err: '', msg: '', manual: null, file: at?.file ?? null, ses: at?.task ? { tid: at.task, view: 'output' } : null })
        }
        get().show()
        kick()
      },
      openSession: (tid, view = 'output', file) => put({ ses: { tid, view, file }, tab: ['overview', 'tracks', 'tasks', 'copies'].includes(get().tab) ? get().tab : 'overview', err: '' }),
      closeSession: () => set({ ses: null }),
      play() {
        const r = current()
        if (r?.phase !== 'running') return
        put({ rooms: swap({ ...r, live: true }) })
        kick()
      },
      // Only a click leads here, and only from the desktop.
      ask(rid, tid) {
        if (!deps.onDesktop()) return
        set({ asking: { rid, tid } })
        const sh = useShell.getState()
        sh.setPanel(null)
        sh.closeToast()
      },
      decide(v) {
        const q = get().asking
        if (!q || !deps.onDesktop()) return
        set({ asking: null })
        const r = find(q.rid), t = r && taskOf(q.rid, q.tid)
        if (!r || t?.st !== 'waiting') return settle('No longer waiting')
        if (v === 'later') return
        const answered = engine.answer(projectsOf(get().projects), r, q.tid, v, gate())
        if (answered === r) return
        const need = scriptFor(r.project, t).steps[t.i].need!, after = answered.tasks.find((x) => x.id === q.tid)!
        const word = after.st === 'stopped' ? 'Stopped' : v === 'deny' || after.denied.includes(need.title) ? 'Denied' : v === 'room' ? 'Allowed in this room' : 'Allowed once'
        put({ rooms: swap({ ...answered, live: true }) })
        settle(word)
        useShell.getState().closeToast()
        record(`${word}: ${need.title} for ${AGENTS[t.agent].name}`, r, 'Task paused', word,
          word === 'Denied' ? 'The agent continued without it.' : 'Applies to this agent’s task only. What a command or request has done cannot be taken back from here.')
        kick()
      },
      act(name, ...args) {
        const r = current()
        if (!r) return false
        const projects = projectsOf(get().projects)
        const run: { [K in keyof Acts]: (...a: Acts[K]) => actions.Out } = {
          pause: (tid) => actions.pause(r, tid),
          resume: (tid) => actions.resume(r, tid),
          stopTask: (tid) => actions.stopTask(r, tid),
          failTask: (tid) => actions.failTask(r, tid),
          retry: (tid) => actions.retry(projects, r, tid, gate()),
          resumeRoom: () => actions.resumeRoom(r),
          editTask: (tid, fields) => actions.editTask(r, tid, fields),
          reassign: (tid, agent) => actions.reassign(projects, r, tid, agent, gate()),
          toggleTaskDep: (tid, dep) => actions.toggleTaskDep(r, tid, dep),
          addTask: (task) => actions.addTask(r, task, gate()),
          shareNote: (text) => actions.shareNote(r, text),
          message: (tid, text) => actions.message(r, tid, text),
        }
        const out = (run[name] as (...a: unknown[]) => actions.Out)(...args) // the pair is checked at the call site
        if ('error' in out) {
          set({ err: out.error, msg: '' })
          return false
        }
        if (out === r) return false
        const tid = typeof args[0] === 'string' ? args[0] : ''
        const q = r.tasks.find((t) => t.id === tid)
        halt(`${r.id}/${tid}`) // a retried or resumed task waits a full interval again
        // Pause and resume leave a stopped room as it was; anything that sets it going makes it run.
        const n = { ...out, live: name === 'resumeRoom' || name === 'resume' || name === 'retry' || name === 'addTask' ? true : out.live }
        set({ err: '', msg: name === 'editTask' ? 'Saved. Sample output follows its prepared script, so it does not change with the wording.' : name === 'reassign' ? 'Reassigned with a new working copy. Permissions given to the previous agent do not carry over.' : '' })
        // A sheet for this task must not come back by itself when the task next waits.
        if (get().asking?.rid === r.id && get().asking?.tid === tid) set({ asking: null })
        put({ rooms: swap(n) })
        settle(name === 'pause' ? 'Paused' : name === 'failTask' ? 'Failed' : 'Stopped')
        if (name === 'stopTask') record('Stopped a room task', r, q!.st, 'Stopped')
        if (name === 'retry') record('Restarted a room task', r, q!.st, 'Queued')
        if (name === 'editTask') record('Edited a room task', r, q!.title, n.tasks.find((t) => t.id === tid)!.title)
        if (name === 'reassign') record('Reassigned a room task', r, AGENTS[q!.agent].name, AGENTS[args[1] as AgentId].name)
        if (name === 'addTask') record('Added a room task', r, 'No task', n.tasks.at(-1)!.title)
        if (name === 'shareNote') record('Shared an instruction with a room', r, 'Not shared', n.shared.at(-1)!.text)
        if (name === 'failTask') tell(n, 'warning', `${AGENTS[q!.agent].name} failed`, q!.title, { task: tid })
        kick()
        return true
      },
      review(name, ...args) {
        const r = current()
        if (!r) return false
        const projects = projectsOf(get().projects)
        const path = typeof args[0] === 'string' ? args[0] : ''
        const run: { [K in keyof Rev]: (...a: Rev[K]) => actions.Out } = {
          verdict: (p, state) => rev.setVerdict(projects, r, p, state),
          pick: (p, pick) => rev.pickVersion(projects, r, p, pick),
          saveManual: (p, text) => rev.saveManual(projects, r, p, text),
          acceptRest: () => rev.acceptRest(projects, r),
          risk: () => rev.setRisk(r),
          preview: () => rev.openPreview(projects, r),
          confirmBox: () => rev.tickConfirm(r),
          back: () => rev.backFromPreview(r),
          merge: (fail) => rev.startMerge(projects, r, !!fail),
          undoMerge: () => rev.undoMerge(r),
          saveSummary: () => rev.saveSummary(r),
          closeRoom: () => rev.closeRoom(r),
        }
        const out = (run[name] as (...a: unknown[]) => actions.Out)(...args) // the pair is checked at the call site
        if ('error' in out) {
          set({ err: out.error, msg: '' })
          return false
        }
        if (out === r) return false
        const WORD = { none: 'Not reviewed', accepted: 'Accepted', rejected: 'Rejected', changes: 'Needs changes', conflict: 'Conflict unresolved', open: 'Conflict unresolved' }
        const file = (room: Room) => engine.filesOf(projects, room).find((f) => f.path === path)
        const manualDone = name === 'verdict' || name === 'pick' || name === 'saveManual'
        put({ rooms: swap(out), err: '', ...(manualDone ? { manual: null } : {}), ...(name === 'closeRoom' ? { view: 'list' as const } : {}) })
        if (manualDone) {
          const was = file(r)!, now = file(out)!
          const via = now.conflict && now.chosen ? ' · using ' + (now.chosen === 'manual' ? 'your manual edit' : AGENTS[now.props.find((p) => p.tid === now.chosen)!.agent].name + '’s version') : ''
          record(`${WORD[now.state]}: ${path}${via}`, r, WORD[was.state], WORD[now.state], 'Change it again in the room’s Review view before merging.')
        }
        if (name === 'acceptRest') record(`Accepted ${engine.filesOf(projects, out).filter((f) => f.state === 'accepted').length - engine.filesOf(projects, r).filter((f) => f.state === 'accepted').length} files`, r, 'Not reviewed', 'Accepted')
        if (name === 'merge') {
          const key = `merge/${r.id}`
          halt(key)
          timers.set(key, scheduler.after(2200, () => {
            timers.delete(key)
            const before = find(r.id)
            if (!before) return
            const done = rev.finishMerge(projects, before)
            if (done === before) return
            put({ rooms: swap(done) })
            if (done.merge.stage === 'failed') {
              record('Merge failed', before, 'Merging', 'Nothing changed', 'The simulated base branch moved. No file was changed.')
              tell(done, 'warning', 'Merge failed', 'The base branch moved. Nothing was changed.', { tab: 'merge' })
              return
            }
            const n = engine.filesOf(projects, done).filter((f) => f.state === 'accepted').length
            record(`Merged ${n} files (simulated)`, before, before.merge.snapshot, `${n} files integrated`, 'The pre-merge snapshot is recorded as an idea only: no repository was changed.')
            tell(done, 'success', 'Merge completed', `${n} files integrated into ${done.branch}.`, { tab: 'merge' })
          }))
        }
        if (name === 'undoMerge') record('Merge undone (simulated)', r, 'Merged', 'Back in review', 'Simulated: no repository was changed, so nothing real was taken back. Review and merge again from the room.')
        if (name === 'closeRoom') {
          r.tasks.forEach((t) => halt(`${r.id}/${t.id}`))
          settle('Stopped')
          record('Closed an Agent Room', r, 'Open', 'Closed')
        }
        kick()
        return true
      },
      openFile: (path) => set({ file: path, manual: null, err: '' }),
      revoked(rooms) {
        put({ rooms, asking: null })
        settle('Stopped')
        kick()
      },
      // Sign out, restart or a visit: no task carries on.
      idle() {
        stopAll()
        put({ rooms: unmerge(get().rooms.map(ended)), asking: null, ses: null })
        settle('Stopped')
      },

      setTab: (tab) => put({ tab, settings: false, ses: null, err: '', msg: '', manual: null }),
      setFilter: (filter) => set({ filter }),
      toggleSettings: () => set({ settings: !get().settings }),
      create(project) {
        put({ view: 'setup', draft: get().draft ?? newDraft(project) })
        get().show()
      },
      edit(change) {
        const d = get().draft
        if (d) put({ draft: change(d) })
      },
      newProject() {
        const d = get().draft
        if (!d) return
        const out = engine.createProject(dataOf(get()), d)
        put('error' in out ? { draft: { ...d, err: out.error } } : { projects: out.data.projects, draft: out.draft })
      },
      start() {
        const d = get().draft
        if (!d) return
        const out = engine.startDraft(dataOf(get()), d, gate())
        if ('error' in out) return put({ draft: { ...d, err: out.error, step: out.step } })
        put({ ...out.data, settings: false })
        const n = out.room.tasks.length
        record(n ? 'Started an Agent Room' : 'Created an empty Agent Room', out.room, 'No room', `${n} tasks assigned (simulated)`, 'Stop it from the room header.')
        get().play()
      },
      empty() {
        get().edit((d) => ({ ...d, agents: [] }))
        get().start()
      },
      stop() {
        const r = current()
        if (!r || !engine.canStop(r)) return
        put({ rooms: swap(engine.stopRoom(r, 'Room stopped by you')), settings: false, asking: null })
        settle('Stopped')
        kick()
        record('Stopped an Agent Room', r, 'Running', 'Stopped')
      },
      rename(name) {
        const r = current()
        if (!r || !name.trim()) return false
        if (looksSecret(name)) {
          useShell.getState().say('Name not saved', 'Leave keys and passwords out of the room name.', 'amb')
          return false
        }
        put({ rooms: swap({ ...r, name: name.trim() }) })
        return true
      },
      remove() {
        const r = current()
        if (!r) return
        put({ rooms: get().rooms.filter((x) => x.id !== r.id), view: 'list', sel: null, settings: false, asking: null, ses: null })
        settle('Room removed')
        kick()
        record('Removed a room from the demo', r, 'Listed', 'Removed')
      },
      // A guest or safe visit starts from the samples. set, not put: nothing from a visit is ever saved.
      visit() {
        get().idle()
        own ??= dataOf(get())
        set({ ...initialRooms(), ...VIEW })
      },
      leave() {
        if (!own) return
        stopAll() // a room started in the visit must not step the person's data
        set({ ...own, ...VIEW })
        own = null
      },
      reset() {
        stopAll()
        // A reset during a visit resets only the visit.
        if (!deps.visiting()) {
          own = null
          if (get().persist) { try { storage?.removeItem(KEY) } catch { /* blocked */ } saved = '' }
        }
        set({ ...initialRooms(), ...VIEW })
        settle('Demo data reset')
        useShell.getState().say('Room demo data reset', 'The sample rooms are back.', 'mint')
      },
    }
  })

  return store
}

export const useRooms = createRoomStore(appScheduler, browserStorage())

/** The window title while one room is open. */
export function roomSubtitle(s: RoomsData): string | null {
  const r = s.view === 'room' ? s.rooms.find((x) => x.id === s.sel) : undefined
  if (!r) return null
  const projects = projectsOf(s.projects)
  return `${projects[r.project].name} — ${r.name} · ${engine.statusOf(r, engine.filesOf(projects, r))[0].toLowerCase()}`
}
