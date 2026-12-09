// Memory actions, ported from design/source/Desktop.dc.html (memAct, memShow, memOpenFile, memReveal). Everything is simulated.
import { create } from 'zustand'
import type { FileName } from '../../apps/code/fixtures'
import { pathOf } from '../../apps/files/filesEngine'
import type { Scheduler } from '../../sim/scheduler'
import { useFiles } from '../../store/files'
import { useIntent } from '../../store/intent'
import { appScheduler, useShell } from '../../store/shell'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { useSession } from '../session/store'
import { addActivity, cleanPath, covers, defaultData, exclusionError, exclusionValue, folderError, index, isLink, NO_FILTERS, parseMemory, scanStep, serializeMemory, sources, type CollItem, type Exclusion, type Filters, type MemData, type Source } from './engine'
import { EXCLUDED_COUNTS, FILES, KNOWN_FOLDERS, REL_KINDS, sourceDef, type RelKind } from './fixtures'

const KEY = 'mosaic.memory.v1'
const TICK_MS = 1300
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type Ui = {
  section: 'overview' | 'sources' | 'search' | 'context' | 'activity' | 'privacy'
  q: string; f: Filters; sel: string | null; meta: boolean; mode: 'find' | 'ask'; ask: string; askQ: string
  ctx: string; tab: 'context' | 'colls'; coll: string; cq: string; picker: boolean; draft: string; rename: string | null
  inspect: string | null; confirm: null | { kind: 'delete' } | { kind: 'remove' | 'coll'; id: string }
  ex: string; exKind: Exclusion['kind']; undo: string | null; exported: boolean; filter: string; adding: boolean; path: string; msg: string; view: string
}
const memUi = (): Ui => ({ section: 'overview', q: '', f: NO_FILTERS, sel: null, meta: false, mode: 'find', ask: '', askQ: '', ctx: 'apinotes', tab: 'context', coll: 'c1', cq: '', picker: false, draft: '', rename: null, inspect: null, confirm: null, ex: '', exKind: 'Folder', undo: null, exported: false, filter: 'All', adding: false, path: '', msg: '', view: 'pulse' })

const SCENES = {
  memory: {},
  memorySources: { section: 'sources' },
  memorySearch: { section: 'search', q: 'Find screenshots containing a login page.', sel: 'login3' },
  memoryAsk: { section: 'search', mode: 'ask', askQ: 'Find everything related to my API v2 migration.' },
  memoryContext: { section: 'context' },
  memoryCollections: { section: 'context', tab: 'colls' },
  memoryActivity: { section: 'activity' },
  memoryPrivacy: { section: 'privacy' },
  memoryDelete: { section: 'privacy', confirm: { kind: 'delete' } },
  memoryEmpty: {},
} satisfies Record<string, Partial<Ui>>
export type MemScene = keyof typeof SCENES

export type MemoryState = MemData & { ui: Ui; persist: boolean }
type Actions = {
  show(patch?: Partial<Ui>): void
  patchUi(patch: Partial<Ui>): void
  /** A move inside the window: also resumes running scans. */
  go(patch: Partial<Ui>): void
  add(path: string): void
  remove(id: string): void
  pause(id: string): void
  resume(id: string): void
  scan(id: string): void
  grant(id: string): void
  revoke(id: string): void
  pauseAll(): void
  resumeAll(): void
  rebuild(): void
  deleteIndex(): void
  exclude(kind: Exclusion['kind'], value: string): void
  include(id: string): void
  setDemo(demo: MemData['demo']): void
  fix(): void
  retry(id: number): void
  keepRel(id: string): void
  removeRel(id: string): void
  restoreRel(id: string): void
  cycleRelKind(id: string, kind: string): void
  collNew(): void
  collRename(id: string, name: string): void
  collDesc(id: string, desc: string): void
  collDelete(id: string): void
  collAdd(id: string, item: CollItem): void
  collLink(id: string, url: string): void
  collRemove(id: string, item: string): void
  openFile(id: string): void
  reveal(id: string): void
  adopt(paths: string[]): void
  idle(): void
  visit(): void
  leave(): void
  reset(): void
  /** A scene writes nothing; null is the person's own data. */
  scene(id: string | null): void
}

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
const dataOf = ({ src, excl, colls, rel, act, deleted, indexing, rebuilding, demo, last, seq, nc }: MemData): MemData =>
  ({ src, excl, colls, rel, act, deleted, indexing, rebuilding, demo, last, seq, nc })
const record = (title: string, detail: string, before: string, after: string, why: string) =>
  useHistory.getState().record({ cat: 'System', title, detail, before, after, can: false, why })
const say = (title: string, body: string, tone: 'mint' | 'amb') => useShell.getState().say(title, body, tone)
const pausedAll = () => say('All indexing is paused', 'Resume all indexing first.', 'amb')
// Opening a window from here also puts away the panel and toast over it.
const front = (app: 'memory' | 'viewer' | 'code' | 'notes' | 'pdf' | 'files') => { const sh = useShell.getState(); sh.open(app); sh.setPanel(null); sh.closeToast() }

/** What first-time setup allowed: exactly these folders, with the sample activity from inside them. */
function adopted(paths: string[]): MemData {
  const empty = defaultData(true)
  const chosen = [...new Set(paths.map(cleanPath))].filter((p) => !folderError(empty, p))
  if (!chosen.length) return empty
  const base = defaultData()
  const src = chosen.map((path, i): Source => {
    const known = KNOWN_FOLDERS[path]
    const def = base.src.find((x) => x.path === path) ?? (known ? sourceDef(known[0], path, known[1], known[2], known[3]) : sourceDef(`s${i}`, path, 12, 'Documents and text', 'Study'))
    return { ...def, perm: true, paused: false, indexed: true, scan: 100, last: '14:05' }
  })
  return { ...base, src, act: base.act.filter((a) => chosen.some((p) => covers({ kind: 'Folder', value: p }, a.path))) }
}

/** `visiting` is read at call time so the store never reads the session at load. */
export function createMemoryStore(scheduler: Scheduler, storage?: Storage_, deps = { visiting: () => !!useSession.getState().mode }) {
  let timer: number | undefined
  const stop = () => { if (timer !== undefined) scheduler.cancel(timer); timer = undefined }
  let saved = ''
  let own: MemData | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return parseMemory(storage?.getItem(KEY) ?? null) } catch { return null } }

  return create<MemoryState & Actions>()((set, get) => {
    const put = (p: Partial<MemoryState>) => {
      set(p)
      if (!get().persist || own || deps.visiting() || !storage) return
      const text = serializeMemory(get())
      if (text === saved) return
      try { storage.setItem(KEY, text); saved = text } catch { /* storage blocked: it still works for this session */ }
    }
    const patchUi = (patch: Partial<Ui>) => set({ ui: { ...get().ui, ...patch } })
    const kick = () => {
      const s = get()
      if (timer !== undefined || s.deleted || s.demo || !sources(s).some((x) => x.status === 'Scanning files')) return
      timer = scheduler.after(TICK_MS, step)
    }
    const step = () => {
      timer = undefined
      const s = get(), next = scanStep(s)
      if (next === s) return
      put(dataOf(next))
      if (s.rebuilding && !next.rebuilding) useNotify.getState().deliver({ app: 'system', type: 'task', priority: 'normal', title: 'Memory index rebuilt', body: 'Allowed folders were indexed again (simulated). Original files were only read.', action: 'Open Memory', dest: { app: 'memory' } })
      kick()
    }
    // Preview puts a file's name in the search box; it must not stay once Memory may not read the file.
    const forget = () => {
      const q = get().ui.q.toLowerCase(), readable = new Set(index(get()).map((r) => r.id))
      if (FILES.some((f) => !readable.has(f.id) && q.includes(f.name.toLowerCase()))) patchUi({ q: '', sel: null })
    }
    const find = (id: string) => sources(get()).find((x) => x.id === id)
    const changed = (id: string, change: Partial<Source>) => get().src.map((x) => (x.id === id ? { ...x, ...change } : x))
    // A change to the data with its Activity row.
    const log = (change: Partial<MemData>, ...row: [string, string, MemData['act'][number]['op'], string]) =>
      put(dataOf(addActivity({ ...get(), ...change }, ...row)))
    const setRel = (change: Partial<MemData['rel']>) => put({ rel: { ...get().rel, ...change } })
    const setColl = (id: string, change: (c: MemData['colls'][number]) => Partial<MemData['colls'][number]>) =>
      put({ colls: get().colls.map((c) => (c.id === id ? { ...c, ...change(c) } : c)) })

    const rebuild = () => {
      if (!sources(get()).some((x) => x.perm && !x.gone)) return say('Nothing to index', 'Add or allow a folder first.', 'amb')
      stop()
      const before = get().deleted ? 'Index deleted' : 'Existing index'
      log({ indexing: true, deleted: false, demo: null, rebuilding: true, src: get().src.map((x) => (x.perm && !x.gone && !x.removed ? { ...x, paused: false, failed: false, indexed: false, scan: 0 } : x)) }, 'All allowed folders', '—', 'Scan', 'Rebuild started')
      patchUi({ confirm: null })
      forget()
      record('Started rebuilding the memory index', 'Allowed folders', before, 'Rebuilding (simulated)', 'Rebuilding reads files again. It does not change them.')
      kick()
    }
    const indexAll = (on: boolean) => {
      log({ indexing: on, src: on ? get().src.map((x) => (x.id === 'downloads' ? x : { ...x, paused: false })) : get().src }, 'All folders', '—', 'Scan', on ? 'Resumed' : 'Paused by you')
      record(on ? 'Resumed Memory indexing' : 'Paused all Memory indexing', 'Every folder', on ? 'Paused' : 'Indexing', on ? 'Indexing' : 'Paused', 'Existing entries stay searchable while paused.')
      kick()
    }
    const addItem = (id: string, item: CollItem) => {
      const c = get().colls.find((x) => x.id === id)
      if (!c || c.items.some((i) => i.id === item.id)) return
      setColl(id, (x) => ({ items: [...x.items, item] }))
      patchUi({ msg: '' })
    }

    return {
      ...(stored() ?? defaultData()), ui: memUi(), persist: true,
      show(patch) {
        patchUi({ confirm: null, inspect: null, ...patch })
        front('memory')
        kick()
      },
      patchUi,
      go(patch) {
        patchUi(patch)
        kick()
      },
      add(path) {
        const s = get()
        const error = folderError(s, path)
        if (error) return patchUi({ msg: error })
        const p = cleanPath(path), prev = s.src.find((x) => x.path === p), known = KNOWN_FOLDERS[p]
        const base = prev ?? (known ? sourceDef(known[0], p, known[1], known[2], known[3]) : sourceDef(`u${s.seq}`, p, 12, 'Documents and text', 'Study'))
        const next: Source = { ...base, removed: false, perm: true, paused: false, gone: false, failed: false, indexed: false, scan: 0, last: 'Never' }
        log({ deleted: false, src: prev ? changed(prev.id, next) : [...s.src, next] }, p, p, 'Scan', 'Allowed by you. Scan started')
        patchUi({ adding: false, path: '', msg: '' })
        record('Added a folder to Memory', p, 'Not indexed', 'Scan started (simulated)', 'Remove it from Memory to stop indexing. Files are not changed.')
        kick()
      },
      remove(id) {
        const x = find(id)
        if (!x) return
        log({ src: changed(id, { removed: true, perm: false, indexed: false }) }, x.path, x.path, 'Scan', 'Removed from Memory. Original files untouched')
        patchUi({ confirm: null, inspect: null })
        forget()
        record('Removed a folder from Memory', x.path, `${x.count.toLocaleString('en-US')} items indexed`, 'Entries removed from the index', 'Original files were not deleted. Add the folder again to index it.')
      },
      pause: (id) => put({ src: changed(id, { paused: true }) }),
      resume(id) {
        if (!get().indexing) return pausedAll()
        put({ src: changed(id, { paused: false }) })
        kick()
      },
      scan(id) {
        const x = find(id)
        if (!x || !x.perm || x.gone) return
        if (!get().indexing) return pausedAll()
        log({ deleted: false, src: changed(id, { scan: 0, paused: false, failed: false }) }, x.path, x.path, 'Scan', 'Scan started')
        kick()
      },
      grant(id) {
        const x = find(id)
        if (!x || x.perm) return
        log({ src: changed(id, { perm: true, indexed: false, scan: 0, paused: false }) }, x.path, x.path, 'Permission', 'Allowed by you (simulated). Scan started')
        record('Allowed Memory to read a folder', x.path, 'Permission required', 'Read access (simulated)', 'Revoke it in Memory or Settings.')
        kick()
      },
      revoke(id) {
        const x = find(id)
        if (!x || !x.perm) return
        log({ src: changed(id, { perm: false, indexed: false }) }, x.path, x.path, 'Permission', 'Revoked by you. Its entries were removed')
        forget()
        record('Revoked a folder permission', x.path, 'Memory could read it', 'Permission required', 'Allow it again to index. Files are not changed.')
      },
      pauseAll: () => indexAll(false),
      resumeAll: () => indexAll(true),
      rebuild,
      deleteIndex() {
        stop()
        const s = get()
        log({ indexing: false, deleted: true, demo: null, rebuilding: false, rel: { removed: {}, kind: {}, kept: {} }, src: s.src.map((x) => ({ ...x, indexed: false, scan: 100, last: 'Never' })), act: [] }, 'Memory index', '—', 'Scan', 'Deleted by you. Original files were not touched')
        patchUi({ confirm: null, exported: false, sel: null })
        forget()
        record('Deleted the memory index', 'Extracted text, thumbnails, metadata, suggested links', 'Index on this computer', 'Empty. Original files kept', 'The index can be rebuilt from your files. The deleted copy cannot be restored.')
      },
      exclude(kind, value) {
        const s = get()
        const error = exclusionError(s, kind, value)
        const val = exclusionValue(kind, value)
        if (error || val === null) return patchUi({ msg: error ?? '' })
        const n = EXCLUDED_COUNTS[val] ?? FILES.filter((f) => covers({ kind, value: val }, f.path)).length
        const home = sources(s).find((x) => covers({ kind: 'Folder', value: x.path }, val))
        log({ excl: [...s.excl, { id: `e${s.seq + 1}`, kind, value: val, n, src: home?.id ?? '' }] }, val.slice(val.lastIndexOf('/') + 1), val, 'Skipped', `Excluded by you. ${n} entries removed from the index`)
        patchUi({ ex: '', msg: '', sel: null, undo: kind === 'File' ? `e${s.seq + 1}` : null })
        forget()
        record('Excluded from Memory', val, 'Could be indexed', `Never indexed; ${n} entries removed`, 'Remove the exclusion to index it again. Files are not changed.')
      },
      include(id) {
        const e = get().excl.find((x) => x.id === id)
        if (!e) return
        put({ excl: get().excl.filter((x) => x.id !== id) })
        record('Removed a Memory exclusion', e.value, 'Excluded', 'Can be indexed again', 'Add the exclusion again to remove the entries.')
      },
      setDemo(demo) {
        if (demo) stop()
        put({ demo })
        forget()
        kick()
      },
      fix() {
        const { demo } = get()
        if (demo === 'corrupt') return rebuild()
        put({ demo: null })
        say(demo === 'storage' ? 'Space freed (simulated)' : 'Search service restarted (simulated)', 'Indexing and search are available again.', 'mint')
        kick()
      },
      retry(id) {
        const e = get().act.find((x) => x.id === id)
        if (e) log({ act: get().act.map((x) => (x.id === id ? { ...x, retry: false } : x)) }, e.file, e.path, 'Failed', 'Tried again: the file is still damaged. Open it to repair it, or exclude it')
      },
      keepRel: (id) => setRel({ kept: { ...get().rel.kept, [id]: true } }),
      removeRel: (id) => setRel({ removed: { ...get().rel.removed, [id]: true } }),
      restoreRel(id) {
        const removed = { ...get().rel.removed }
        delete removed[id]
        setRel({ removed })
      },
      cycleRelKind(id, kind) {
        const { rel } = get()
        const next = REL_KINDS[(REL_KINDS.indexOf(kind as RelKind) + 1) % REL_KINDS.length]
        setRel({ kind: { ...rel.kind, [id]: next }, kept: { ...rel.kept, [id]: true } })
      },
      collNew() {
        const { ui, colls, nc } = get()
        const name = ui.draft.trim()
        if (!name) return patchUi({ msg: 'Type a name first.' })
        if (colls.some((c) => c.name.toLowerCase() === name.toLowerCase())) return patchUi({ msg: 'A collection with that name exists.' })
        const id = `c${nc + 1}`
        put({ nc: nc + 1, colls: [...colls, { id, name, desc: '', items: [] }] })
        patchUi({ coll: id, draft: '', msg: '', picker: true, cq: '' })
      },
      collRename(id, raw) {
        const name = raw.trim()
        if (!name) return patchUi({ msg: 'A collection needs a name.' })
        setColl(id, () => ({ name }))
        patchUi({ rename: null, msg: '' })
      },
      collDesc: (id, desc) => setColl(id, () => ({ desc })),
      collDelete(id) {
        const left = get().colls.filter((c) => c.id !== id)
        put({ colls: left })
        patchUi({ coll: left[0]?.id ?? '', confirm: null })
      },
      collAdd: addItem,
      collLink(id, raw) {
        const url = raw.trim()
        if (!isLink(url)) return patchUi({ msg: 'Enter a full link that starts with https://' })
        addItem(id, { k: 'link', id: url })
        patchUi({ path: '' })
      },
      collRemove: (id, item) => setColl(id, (c) => ({ items: c.items.filter((i) => i.id !== item) })),
      openFile(id) {
        const r = index(get()).find((x) => x.id === id)
        if (!r) return say('File unavailable', 'It is no longer in the permitted index. Check Memory, Indexed sources.', 'amb')
        // shortcut: the Notes window holds only the standup note, so other notes open in the viewer; drop this when Notes can show any note.
        if (r.app && r.app !== 'viewer' && (r.app !== 'notes' || r.note === 'standup')) {
          if (r.app === 'code') useIntent.getState().send({ space: useShell.getState().current, app: 'code', file: r.name as FileName }) // sample data: the one code file with an app is a Code file
          return front(r.app)
        }
        patchUi({ view: id })
        front('viewer')
      },
      reveal(id) {
        const r = index(get()).find((x) => x.id === id)
        if (!r) return
        const { fs } = useFiles.getState()
        const all = Object.values(fs.nodes)
        const node = all.find((n) => n.name === r.name && pathOf(fs, n.id) === r.path) ?? all.find((n) => n.name === r.name) // moved files keep their sample path here
        if (!node) return say('Not in the sample folders', `The simulated Files window does not hold ${r.path}.`, 'amb')
        useIntent.getState().send({ space: useShell.getState().current, app: 'files', id: node.id })
        front('files')
      },
      adopt(paths) {
        stop()
        put({ ...adopted(paths), ui: memUi() })
      },
      // Sign out, restart or a visit: nothing keeps scanning.
      idle() {
        stop()
        patchUi({ confirm: null })
      },
      // A guest or safe visit starts with no folder access. set, not put: nothing from a visit is ever saved.
      visit() {
        stop()
        own ??= dataOf(get())
        set({ ...defaultData(true), ui: memUi() })
      },
      leave() {
        if (!own) return
        stop()
        set({ ...own, ui: memUi() })
        own = null
      },
      reset() {
        stop()
        // A reset during a visit resets only the visit: the person's saved data and `own` stay.
        const visit = deps.visiting()
        if (!visit) {
          own = null
          if (get().persist) { try { storage?.removeItem(KEY) } catch { /* blocked */ } saved = '' }
        }
        set({ ...defaultData(visit), ui: memUi() })
        say('Memory demo data restored', visit ? 'This visit starts with no folders.' : 'Sample folders, collections, exclusions and activity are back.', 'mint')
      },
      scene(id) {
        stop()
        const view: Partial<Ui> = id !== null && Object.hasOwn(SCENES, id) ? SCENES[id as MemScene] : {}
        // `own` is left held: only leave() returns it, and a visit never sees the stored data.
        const data = id === null ? (own ? defaultData(true) : stored() ?? defaultData()) : defaultData(id === 'startup' || id === 'memoryEmpty')
        set({ ...data, ui: { ...memUi(), ...view }, persist: id === null })
      },
    }
  })
}

export const useMemory = createMemoryStore(appScheduler, browserStorage())
