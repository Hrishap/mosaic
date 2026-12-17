import { create } from 'zustand'
import { useShell } from '../../store/shell'
import { looksSecret } from '../agents/engine'
import { useAgents } from '../agents/store'
import { useHistory } from '../history/store'
import { useSession } from '../session/store'
import * as engine from './engine'
import { initialRooms, newDraft, projectsOf, type Draft, type Room, type RoomsData } from './engine'

const KEY = 'mosaic.rooms.v1'
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type RoomFilter = 'all' | 'active' | 'done' | 'saved' | 'history'
export type RoomState = RoomsData & { filter: RoomFilter; settings: boolean; persist: boolean }
type Actions = {
  load(scene: string | null): void
  show(): void
  list(): void
  open(id: string): void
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

const VIEW = { filter: 'all' as const, settings: false }
const dataOf = ({ rooms, projects, seq, view, sel, tab, draft }: RoomsData): RoomsData => ({ rooms, projects, seq, view, sel, tab, draft })
const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }

function sceneState(scene: string): Partial<RoomState> {
  if (scene === 'rooms') return { view: 'list' }
  if (scene === 'roomsetup') return { view: 'setup', draft: { ...newDraft(), step: 4 } }
  if (scene === 'roomempty') return { view: 'room', sel: 'r4' }
  return {}
}

/** `visiting` is read at call time so tests can pass their own. */
export function createRoomStore(storage?: Storage_, deps = { visiting: () => !!useSession.getState().mode }) {
  let saved = ''
  let own: RoomsData | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return engine.parseRooms(storage?.getItem(KEY) ?? null) } catch { return null } }

  return create<RoomState & Actions>()((set, get) => {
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

    return {
      ...(stored() ?? initialRooms()), ...VIEW, persist: true,
      load(scene) {
        if (!scene) return
        set({ ...initialRooms(), ...VIEW, ...sceneState(scene), persist: false })
      },
      show: () => useShell.getState().open('room'),
      list: () => put({ view: 'list', settings: false }),
      cancel: () => put({ view: 'list', draft: null }),
      open(id) {
        const r = get().rooms.find((x) => x.id === id)
        put(r ? { view: 'room', sel: id, settings: false, tab: r.phase === 'merged' || r.phase === 'closed' ? 'merge' : 'overview' } : { view: 'list' })
        get().show()
      },
      setTab: (tab) => put({ tab, settings: false }),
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
      },
      empty() {
        get().edit((d) => ({ ...d, agents: [] }))
        get().start()
      },
      stop() {
        const r = current()
        if (!r || !engine.canStop(r)) return
        put({ rooms: swap(engine.stopRoom(r, 'Room stopped by you')), settings: false })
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
        put({ rooms: get().rooms.filter((x) => x.id !== r.id), view: 'list', sel: null, settings: false })
        record('Removed a room from the demo', r, 'Listed', 'Removed')
      },
      // A guest or safe visit starts from the samples. set, not put: nothing from a visit is ever saved.
      visit() {
        own ??= dataOf(get())
        set({ ...initialRooms(), ...VIEW })
      },
      leave() {
        if (!own) return
        set({ ...own, ...VIEW })
        own = null
      },
      reset() {
        // A reset during a visit resets only the visit.
        if (!deps.visiting()) {
          own = null
          if (get().persist) { try { storage?.removeItem(KEY) } catch { /* blocked */ } saved = '' }
        }
        set({ ...initialRooms(), ...VIEW })
        useShell.getState().say('Room demo data reset', 'The sample rooms are back.', 'mint')
      },
    }
  })
}

export const useRooms = createRoomStore(browserStorage())

/** The window title while one room is open. */
export function roomSubtitle(s: RoomsData): string | null {
  const r = s.view === 'room' ? s.rooms.find((x) => x.id === s.sel) : undefined
  if (!r) return null
  const projects = projectsOf(s.projects)
  return `${projects[r.project].name} — ${r.name} · ${engine.statusOf(r, engine.filesOf(projects, r))[0].toLowerCase()}`
}
