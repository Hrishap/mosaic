// Adaptive Modes actions, ported from design/source/Desktop.dc.html (modeApply, modeStep, modeDo, modeFinish, modeUndo, modeAct). Everything is simulated.
import { create } from 'zustand'
import type { Scheduler } from '../../sim/scheduler'
import { topZ } from '../../shell/engine'
import type { SpaceId } from '../../shell/fixtures'
import { APPS } from '../../shell/apps'
import type { AppId, Win } from '../../shell/types'
import { registerModeUndo, type UndoResult } from '../../store/undo'
import { usePreferences } from '../../store/preferences'
import { appScheduler, useShell } from '../../store/shell'
import { useHistory } from '../history/store'
import { agentName, type AgentId } from '../agents/engine'
import { useAgents } from '../agents/store'
import { canRead } from '../memory/engine'
import { useMemory } from '../memory/store'
import type { AppKey, Rules } from '../notify/engine'
import { useNotify } from '../notify/store'
import { useQuick } from '../quick/store'
import { useSession } from '../session/store'
import { useSoftware } from '../software/store'
import type { SoftId } from '../software/fixtures'
import { check, defaultData, hintFor, memoryOf, parseModes, plan, serializeModes, type Hint, type Item, type Mode, type ModesData, type Plan, type Snap, type World } from './engine'
import { modeBase } from './fixtures'

const KEY = 'mosaic.modes.v1'
const STEP_MS = 380
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** What a switch changes, kept whole so Undo can put it back. */
export type Before = {
  current: SpaceId; sets: Record<SpaceId, Win[]>; rules: Rules
  focus: boolean; focusMin: number; focusPreset: string; custom: { min: number; allow: Record<string, boolean> }
  agent: AgentId | null // the default agent before the switch changed it; null until it does
  keep: Pick<ModesData, 'term' | 'web' | 'brk' | 'coll' | 'muted' | 'silenced' | 'hid' | 'startedFocus' | 'allowBy' | 'presenting' | 'active' | 'previous'>
}
export type Run = { id: string; source: 'config' | 'memory'; items: Item[]; at: number; state: 'running' | 'interrupted' | 'done'; quiet: boolean; before: Before; skipped: string[]; blocked: string[] }
export type Review = { id: string; source: 'config' | 'memory'; skip: Record<string, boolean>; layout: string | null }
export type Ui = { page: 'home' | 'edit' | 'suggest'; sel: string; step: number; msg: string; confirm: string | null; look: { id: string; layout: string } | null }
export type ModesState = ModesData & {
  rev: Review | null; run: Run | null; undoable: { before: Before; name: string; entry: string } | null
  draft: Mode | null; ui: Ui; card: Hint | null; hinted: Hint | null; dismissed: string[]; display: boolean; persist: boolean
}
type Actions = {
  review(id: string, o?: { source?: 'config' | 'memory'; layout?: string }): void
  toggle(key: string): void; letAgents(): void; skipAll(off: boolean): void; setSource(s: 'config' | 'memory'): void; pickLayout(id: string): void
  setAgents(by: Partial<Record<string, Mode['agent']>>): void
  apply(): void; stop(): void; resume(): void; abandon(undo: boolean): void; undo(): void; closeReview(): void
  quickSwitch(id: string): void
  newDraft(): void; editMode(id: string, step?: number): void; field(k: string, v?: unknown): void; capture(): void; save(): void; discard(): void
  duplicate(id: string): void; askDelete(id: string): void; cancelDelete(): void; remove(id: string): void; resetMode(id: string): void; forget(id: string): void
  select(id: string): void; look(id: string, layout: string): void; page(p: Ui['page']): void; step(n: number): void; toggleDisplay(): void
  hint(space: string): void; hintPreview(): void; hintSwitch(): void; hintDismiss(): void; hintNever(): void; setSuggest(on: boolean): void; restoreHint(key: string): void
  simMeeting(): void; simBreak(): void; present(on: boolean): void
  visit(): void; leave(): void; idle(): void; load(scene: string | null): void; reset(): void
  /** The History entry's Undo: only the latest switch. */
  undoEntry(entry: string): UndoResult
}

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
const copy = <T,>(v: T): T => structuredClone(v)
const uiOf = (d: ModesData): Ui => ({ page: 'home', sel: d.active ?? d.list[0].id, step: 0, msg: '', confirm: null, look: null })
const dataOf = (s: ModesData): ModesData => ({
  list: s.list, active: s.active, previous: s.previous, recent: s.recent, suggest: s.suggest, memory: s.memory, term: s.term, web: s.web, brk: s.brk, coll: s.coll,
  muted: s.muted, silenced: s.silenced, hid: s.hid, startedFocus: s.startedFocus, allowBy: s.allowBy, presenting: s.presenting, n: s.n,
})
const WINDOW_KINDS = ['space', 'open', 'doc', 'layout']
const QUIET_SKIPS = [...WINDOW_KINDS, 'agent']
const KEEP = ['term', 'web', 'brk', 'coll', 'muted', 'silenced', 'hid', 'startedFocus', 'allowBy', 'presenting', 'active', 'previous'] as const

// Effects on the other stores sit up here so the engine and the rest of this file stay plain.
const say = (title: string, body: string, tone: 'mint' | 'amb') => useShell.getState().say(title, body, tone)
const record = (e: Parameters<ReturnType<typeof useHistory.getState>['record']>[0]) => useHistory.getState().record(e)
export const installed = (app: string) => !!app && (app.startsWith('x-') ? !!useSoftware.getState().apps[app.slice(2) as SoftId] : Object.hasOwn(APPS, app))
export const appName = (app: string) => (Object.hasOwn(APPS, app) ? APPS[app as AppId].name : app)
const collName = (id: string) => useMemory.getState().colls.find((c) => c.id === id)?.name
const nameOf = (d: ModesData, id: string | null) => d.list.find((m) => m.id === id)?.name ?? 'No mode'

/** What is true on the desktop right now: the engine reads this and nothing else. */
export function readWorld(display: boolean, brk: number): World {
  const sh = useShell.getState(), q = useQuick.getState(), rules = useNotify.getState().rules
  const a = useAgents.getState()
  return {
    agents: {
      def: a.def, name: (id) => agentName(a, id), ready: (id) => a.st[id] === 'ready',
      busy: [...new Set(a.sessions.filter((s) => s.phase === 'working' || s.phase === 'waiting').map((s) => s.agent))],
    },
    current: sh.current, sets: sh.sets, installed, appName, collName, display, rules, focus: q.focus, focusMin: q.focusMin,
    brk, notifyOn: rules.on, folderOk: (path) => canRead(useMemory.getState(), path),
  }
}
function openWin(app: AppId) {
  if (!installed(app)) return
  const sh = useShell.getState()
  sh.open(app)
}
function setFocus(on: boolean, min = 0) {
  const q = useQuick.getState()
  if (on) { if (min) q.duration(min); q.startFocus('custom') } else if (q.focus) q.endFocus(false)
}

export function createModesStore(scheduler: Scheduler, storage?: Storage_, deps = { phase: () => useSession.getState().phase as string, visiting: () => !!useSession.getState().mode }) {
  const timers = new Map<string, number>()
  const stop = (k: string) => { const t = timers.get(k); if (t !== undefined) scheduler.cancel(t); timers.delete(k) }
  const later = (k: string, ms: number, run: () => void) => { stop(k); timers.set(k, scheduler.after(ms, () => { timers.delete(k); run() })) }
  let reverting = 0 // Undo moves the workspace back; that is not an event to suggest on
  let saved = ''
  let own: ModesData | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return parseModes(storage?.getItem(KEY) ?? null) } catch { return null } }

  return create<ModesState & Actions>()((set, get) => {
    const put = (p: Partial<ModesState>) => {
      set(p)
      if (!get().persist || own || deps.visiting() || !storage) return
      const text = serializeModes(dataOf(get()))
      if (text === saved) return
      try { storage.setItem(KEY, text); saved = text } catch { /* storage blocked: it still works for this session */ }
    }
    const ui = (patch: Partial<Ui>, more: Partial<ModesState> = {}) => put({ ...more, ui: { ...get().ui, ...patch } })
    const byId = (id: string | null) => get().list.find((m) => m.id === id)
    const world = () => readWorld(get().display, get().brk)
    const planFor = (id: string, source: 'config' | 'memory', skip: Record<string, boolean>, layout?: string | null): Plan | null => plan(get(), world(), id, source, skip, layout)
    const before = (): Omit<Before, 'agent'> => {
      const sh = useShell.getState(), q = useQuick.getState(), s = get()
      return {
        current: sh.current, sets: copy(sh.sets), rules: copy(useNotify.getState().rules), focus: q.focus, focusMin: q.focusMin, focusPreset: q.focusPreset, custom: copy(q.custom) as Before['custom'],
        keep: Object.fromEntries(KEEP.map((k) => [k, copy(s[k])])) as Before['keep'],
      }
    }
    const snapOf = (b: Before): Snap => ({ current: b.current, sets: b.sets, focus: b.focus, focusMin: b.focusMin, rules: b.rules, muted: b.keep.muted })
    const open = (layer: 'modereview' | null) => { const sh = useShell.getState(); sh.setPanel(null); sh.closeToast(); sh.setLayer(layer) }
    const inMotion = () => usePreferences.getState().motion === 'on'

    // One change from the list. Nothing is closed: windows outside a layout are minimised.
    const doItem = (item: Item, run: Run) => {
      const sh = useShell.getState(), n = useNotify.getState(), rules = n.rules, s = get(), op = item.op as Record<string, never> & { v?: unknown }
      const kind = item.key.split(':')[0]
      if (kind === 'space') return sh.setSpace(op.v as SpaceId)
      if (kind === 'open') return openWin(op.v as AppId)
      if (kind === 'doc') {
        openWin(op.v as AppId)
        // shortcut: the Notes window holds one sample note, so a doc's own note text is not ported; upgrade when Notes has several.
        if (op.v === 'viewer') useMemory.getState().patchUi({ view: String(op.doc) })
        return
      }
      if (kind === 'layout') {
        const space = sh.current, here = sh.sets[space], top = topZ(here)
        const frames = op.wins as unknown as { app: AppId; x: number; y: number; w: number; h: number; z: number; min?: boolean }[]
        const keep = ((op as { keep?: AppId[] }).keep ?? []), pres = (op as { presenting?: string[] }).presenting
        const next = here.map((w) => {
          const t = frames.find((q) => q.app === w.app)
          return t ? { ...w, x: t.x, y: t.y, w: t.w, h: t.h, z: top + t.z, min: !!t.min, max: false, group: null } : w.app === 'modes' || keep.includes(w.app) ? w : { ...w, min: true }
        })
        sh.setLayout(space, next)
        return put({ presenting: pres ? { layout: String(op.name), hidden: pres } : null })
      }
      if (kind === 'term') return put({ term: { ...s.term, [String(op.space)]: String(op.v) } })
      if (kind === 'web') return put({ web: { ...s.web, [String(op.space)]: String(op.v) } })
      if (kind === 'allow') { useQuick.getState().useProfile({ ...(op.v as Record<string, boolean>) }); return put({ allowBy: nameOf(s, run.id) }) }
      if (kind === 'sound') {
        const apps = { ...rules.apps }
        s.muted.forEach((k) => { apps[k] = { ...apps[k], sound: true } })
        const mute = ((op as { mute?: AppKey[] }).mute ?? []).filter((k) => apps[k]?.sound !== false)
        mute.forEach((k) => { apps[k] = { ...apps[k], sound: false } })
        n.setRule({ apps, sound: op.v === 'silent' ? false : s.silenced ? true : rules.sound })
        return put({ muted: (op as { mute?: AppKey[] }).mute ?? [], silenced: op.v === 'silent' })
      }
      if (kind === 'previews') { n.setRule({ previews: !!op.v }); return put({ hid: !!(op as { by?: boolean }).by }) }
      if (kind === 'focus') { setFocus(!!op.v, Number((op as { min?: number }).min ?? 0)); return put({ startedFocus: !!op.v }) }
      if (kind === 'break') return put({ brk: Number(op.v) })
      if (kind === 'colls') return put({ coll: op.v as unknown as string[] })
      if (kind === 'agent') useAgents.getState().makeDefault(op.v as AgentId, true)
    }

    const interrupt = () => { stop('run'); const r = get().run; if (r?.state === 'running') set({ run: { ...r, state: 'interrupted' } }) }
    const tick = () => later('run', inMotion() ? STEP_MS : 40, step)
    const step = () => {
      const run = get().run
      if (!run || run.state !== 'running') return
      if (deps.phase() !== 'desktop') return interrupt()
      if (run.at >= run.items.length) return finish()
      // Moving to another workspace or opening an app clears the layer; if the person was watching, put the review back.
      const watching = useShell.getState().layer === 'modereview'
      const item = run.items[run.at]
      let { before } = run
      if (item.key === 'agent') {
        // An interrupted switch can be finished after the agent was disconnected: then it is not applied, or counted.
        const a = useAgents.getState()
        if (a.st[(item.op as { v: AgentId }).v] !== 'ready') {
          set({ run: { ...run, items: run.items.filter((i) => i !== item), blocked: [...run.blocked, item.title] } })
          return tick()
        }
        before = { ...before, agent: a.def } // noted only when it really changes, so Undo leaves a hand-picked default alone
      }
      doItem(item, run)
      if (watching && useShell.getState().layer !== 'modereview') open('modereview')
      const now = get().run
      if (now) set({ run: { ...now, before, at: now.at + 1 } })
      tick()
    }
    const finish = () => {
      const run = get().run
      const mode = run && byId(run.id)
      if (!run || !mode) return set({ run: null })
      const s = get(), from = run.before.keep.active, memory = { ...s.memory }
      if (from && from !== run.id) { const m = byId(from); if (m) memory[from] = memoryOf(m, snapOf(run.before)) }
      const changed = run.items.length
      const entry = record({
        cat: 'System', title: `Switched to ${mode.name} mode`, detail: `${changed} ${changed === 1 ? 'change' : 'changes'} applied${run.skipped.length ? `, ${run.skipped.length} skipped` : ''}`,
        before: from ? `${nameOf(s, from)} mode` : 'No mode', after: `${mode.name} mode`, can: true, why: 'Undo restores settings and window positions. Apps that were opened stay open.', data: { kind: 'mode' },
      })
      put({
        active: run.id, previous: from && from !== run.id ? from : s.previous, recent: [run.id, ...s.recent.filter((x) => x !== run.id)].slice(0, 4), memory,
        undoable: { before: run.before, name: mode.name, entry }, run: { ...run, state: 'done' }, hinted: s.hinted?.mode === run.id ? null : s.hinted,
      })
      if (run.quiet) say(`${mode.name} mode is on`, `${changed} ${changed === 1 ? 'setting' : 'settings'} changed. Windows were not moved. Undo it from Adaptive Modes.`, 'mint')
    }
    const start = (id: string, source: 'config' | 'memory', skip: Record<string, boolean>, layout: string | null, quiet: boolean) => {
      const p = planFor(id, source, skip, layout)
      if (!p) return
      // A quiet switch is settings only: windows, workspace and layout are never touched, whatever the list holds.
      // Neither is the default agent, which changes only after a preview.
      const items = p.items.filter((i) => i.on && !(quiet && QUIET_SKIPS.includes(i.key.split(':')[0])))
      put({ run: { id, source, items, at: 0, state: 'running', quiet, before: { ...before(), agent: null }, skipped: p.items.filter((i) => !items.includes(i)).map((i) => i.title), blocked: p.blocked.map((b) => b.title) }, card: null })
      if (!quiet) open('modereview')
      tick()
    }
    const blocked = () => { const r = get().run; return !!r && r.state !== 'done' }

    // Put back what the latest switch changed. Windows that were opened stay open.
    const revert = (b: Before) => {
      reverting++
      try { revert1(b) } finally { reverting-- }
    }
    const revert1 = (b: Before) => {
      const sh = useShell.getState()
      const sets = Object.fromEntries((Object.keys(sh.sets) as SpaceId[]).map((k) => {
        const old = b.sets[k] ?? [], now = sh.sets[k]
        const added = now.filter((w) => !old.some((q) => q.app === w.app)), back = old.filter((q) => now.some((w) => w.app === q.app))
        return [k, [...added.map((w, i) => ({ ...w, z: i })), ...back.map((w) => ({ ...w, z: w.z + added.length }))]]
      })) as Record<SpaceId, Win[]>
      useShell.setState({ sets, current: b.current, layer: null })
      const n = useNotify.getState()
      n.setRule({ allow: b.rules.allow, sound: b.rules.sound, previews: b.rules.previews, apps: b.rules.apps, important: b.rules.important })
      const q = useQuick.getState()
      if (b.focus) { if (!q.focus) q.startFocus('custom') } else if (q.focus) q.endFocus(false)
      useQuick.setState({ focusPreset: b.focusPreset as typeof q.focusPreset, focusMin: b.focusMin, custom: b.custom })
      const keep = { ...b.keep }
      if (keep.active && !get().list.some((m) => m.id === keep.active)) keep.active = null
      if (keep.previous && !get().list.some((m) => m.id === keep.previous)) keep.previous = null
      if (b.agent) useAgents.getState().makeDefault(b.agent, true)
      put({ ...keep, undoable: null, run: null })
    }

    const hintFits = (space: string): Hint | null => {
      const s = get(), h = hintFor(space)
      if (!h || !s.suggest.on || s.suggest.never.includes(space) || s.dismissed.includes(space) || deps.phase() !== 'desktop') return null
      const act = byId(s.active)
      if (!byId(h.mode) || s.active === h.mode || (space !== 'meet' && act && act.space === space)) return null
      return h
    }
    const blank = (id: string): Mode => modeBase(id, '', '', 'spark', { custom: true, layouts: [], layout: '' })

    const initial = stored() ?? defaultData()
    saved = serializeModes(initial) // nothing is written until something changes
    return {
      ...initial, rev: null, run: null, undoable: null, draft: null, ui: uiOf(initial), card: null, hinted: null, dismissed: [], display: false, persist: true,

      // Opens the review. Nothing changes until Apply.
      review(id, o = {}) {
        if (blocked()) return open('modereview')
        if (!byId(id)) return
        put({ rev: { id, source: o.source ?? 'config', skip: {}, layout: o.layout ?? null }, run: null, card: null })
        open('modereview')
      },
      toggle(key) { const r = get().rev; if (r) set({ rev: { ...r, skip: { ...r.skip, [key]: !r.skip[key] } } }) },
      skipAll(off) {
        const r = get().rev
        if (!r) return
        const skip: Record<string, boolean> = {}
        if (off) for (let n = 0; n < 4; n++) planFor(r.id, r.source, skip, r.layout)?.items.forEach((i) => { skip[i.key] = true })
        set({ rev: { ...r, skip } })
      },
      letAgents() { const r = get().rev; if (r) set({ rev: { ...r, skip: { ...r.skip, '+agent': true, allow: false } } }) },
      setSource(source) { const r = get().rev; if (r) set({ rev: { ...r, source, skip: {} } }) },
      pickLayout(id) { const r = get().rev; if (r) set({ rev: { ...r, layout: id, skip: { ...r.skip, layout: false } } }) },
      apply() {
        const r = get().rev
        if (blocked()) return open('modereview')
        if (r) start(r.id, r.source, r.skip, r.layout, false)
      },
      stop() { stop('run'); const r = get().run; if (r) set({ run: { ...r, state: 'interrupted' } }) },
      resume() { const r = get().run; if (r) { set({ run: { ...r, state: 'running' } }); later('run', 60, step) } },
      abandon(undo) {
        const r = get().run
        if (!r) return
        stop('run')
        put({ undoable: { before: r.before, name: nameOf(get(), r.id), entry: '' }, run: null, rev: null })
        if (undo) return get().undo()
        open(null)
        say('Switch left unfinished', `${r.at} of ${r.items.length} changes stay. ${nameOf(get(), get().active)} is still the active mode.`, 'amb')
      },
      undo() {
        const u = get().undoable
        if (!u) return
        revert(u.before)
        if (u.entry) useHistory.getState().markUndone(u.entry)
        say('Switch undone', 'Settings and window positions are back. Apps that were opened are still open.', 'mint')
      },
      closeReview() { const r = get().run; put({ rev: null, run: r?.state === 'done' ? null : r }); open(null) },
      undoEntry(entry) {
        const u = get().undoable
        if (!u || u.entry !== entry) { const error = 'Only the latest mode switch can be undone.'; say('Cannot undo this switch', error, 'amb'); return { ok: false, error } }
        get().undo()
        return { ok: true }
      },
      // "Switch" on a suggestion: settings only, no window or workspace changes.
      quickSwitch(id) {
        if (blocked()) return open('modereview')
        start(id, 'config', {}, null, true)
      },

      setAgents(by) { put({ list: get().list.map((m) => ({ ...m, agent: by[m.id] ?? m.agent })) }) },
      newDraft() { const id = `c${get().n + 1}`; ui({ page: 'edit', step: 0, msg: '', confirm: null }, { draft: blank(id), n: get().n + 1 }) },
      editMode(id, step = 0) { const m = byId(id); if (m) ui({ page: 'edit', sel: id, step, msg: '', confirm: null }, { draft: copy(m), rev: null }) },
      field(k, v) {
        const d0 = get().draft
        if (!d0) return
        const d = copy(d0), [a, b] = k.split(':') as [string, string]
        if (a === 'role') { d.roles[b] = String(v); if (!v) delete d.open[b]; else if (!d0.roles[b]) d.open[b] = true }
        else if (a === 'open') d.open[b] = !d.open[b]
        else if (a === 'allow') { if (d.allow[b as AppKey]) delete d.allow[b as AppKey]; else d.allow[b as AppKey] = true }
        else if (a === 'coll' || a === 'doc') { const f = a === 'coll' ? 'colls' : 'docs'; d[f] = d[f].includes(b) ? d[f].filter((x) => x !== b) : [...d[f], b] }
        else if (a === 'switchSpace') d.switchSpace = !d.switchSpace
        else if (a === 'focusMin' || a === 'breakEvery') d[a] = Number(v)
        else (d as Record<string, unknown>)[a] = v
        set({ draft: d })
      },
      capture() {
        const d = get().draft, sh = useShell.getState()
        if (!d) return
        const wins = sh.sets[sh.current].filter((w) => w.app !== 'modes' && !w.min).map((w) => ({ app: w.app, x: w.x, y: w.y, w: w.w, h: w.h, z: w.z, min: false }))
        if (!wins.length) return ui({ msg: 'No windows are visible to save. Open some, then try again.' })
        const id = `saved${d.saved.length + 1}`
        ui({ msg: `Saved ${wins.length} windows as a layout.` }, { draft: { ...d, saved: [...d.saved, { id, slots: [], name: `My layout ${d.saved.length + 1}`, desc: `${wins.map((w) => appName(w.app)).join(', ')}, as arranged now.`, wins }], layout: id } })
      },
      save() {
        const d = get().draft
        if (!d) return
        const err = check(get(), d)
        if (err) return ui({ step: 0, msg: err })
        const clean = { ...d, name: d.name.trim() }, known = !!byId(d.id), memory = { ...get().memory }
        delete memory[d.id]
        ui({ page: 'home', sel: d.id, msg: `${known ? 'Saved' : 'Created'} ${clean.name}.${get().active === d.id ? ' It is active now: preview it again to apply the changes.' : ' Preview it when you want to use it.'}` },
          { list: known ? get().list.map((x) => (x.id === d.id ? clean : x)) : [...get().list, clean], draft: null, memory })
      },
      discard() { ui({ page: 'home', sel: byId(get().ui.sel) ? get().ui.sel : get().list[0].id }, { draft: null }) },
      duplicate(id) {
        const m = byId(id), s = get()
        if (!m) return
        let name = `${m.name} copy`, i = 2
        while (s.list.some((x) => x.name === name)) name = `${m.name} copy ${i++}`
        const nid = `c${s.n + 1}`
        ui({ sel: nid, page: 'home', msg: `Duplicated as ${name}.` }, { n: s.n + 1, list: [...s.list, { ...copy(m), id: nid, name, custom: true }] })
      },
      askDelete(id) { ui({ confirm: id }) },
      cancelDelete() { ui({ confirm: null }) },
      remove(id) {
        const m = byId(id), s = get()
        if (!m || !m.custom) return // built-in modes cannot be deleted
        const list = s.list.filter((x) => x.id !== id), memory = { ...s.memory }
        delete memory[id]
        const was = s.active === id
        // The undo of a switch from or into this mode stays; it never throws if the mode is gone (revert checks the list).
        ui({ sel: list[0].id, page: 'home', confirm: null, msg: `Deleted ${m.name}.${was ? ' It was active: your current settings and windows stay as they are.' : ''}` },
          { list, memory, active: was ? null : s.active, previous: s.previous === id ? null : s.previous, recent: s.recent.filter((x) => x !== id) })
      },
      resetMode(id) {
        const seed = defaultData().list.find((x) => x.id === id)
        if (seed) ui({ msg: `${seed.name} is back to its original configuration.` }, { list: get().list.map((x) => (x.id === id ? seed : x)) })
      },
      forget(id) { const memory = { ...get().memory }; delete memory[id]; ui({ msg: 'Forgot how you left it.' }, { memory }) },
      select(id) { ui({ sel: id, page: 'home', confirm: null, look: null }, { draft: null }) },
      look(id, layout) { ui({ page: 'home', look: { id, layout } }) },
      page(p) { ui({ page: p, confirm: null }, { draft: null }) },
      step(n) { ui({ step: n }) },
      toggleDisplay() { set({ display: !get().display }) },

      hint(space) {
        stop('card')
        // A switch moves the workspace itself, and so does its Undo: neither is a reason to suggest anything.
        if (get().run || reverting) return set({ card: null })
        const h = hintFits(space)
        if (!h) return set({ card: null, hinted: byId(get().active) && get().active === hintFor(space)?.mode ? null : get().hinted })
        const quiet = useQuick.getState().focus && space !== 'meet'
        set({ hinted: h, card: quiet ? null : h })
        if (!quiet) later('card', 20000, () => set({ card: null }))
      },
      hintPreview() { const h = get().hinted; if (h) get().review(h.mode) },
      hintSwitch() { const h = get().hinted; if (h) get().quickSwitch(h.mode) },
      hintDismiss() { const h = get().hinted; stop('card'); if (h) put({ card: null, hinted: null, dismissed: [...get().dismissed, h.key] }) },
      hintNever() {
        const h = get().hinted
        stop('card')
        if (!h) return
        put({ card: null, hinted: null, suggest: { ...get().suggest, never: [...get().suggest.never, h.key] } })
        say('Won’t suggest this again', 'Change that under Adaptive Modes, Suggestions.', 'mint')
      },
      setSuggest(on) { stop('card'); put({ suggest: { ...get().suggest, on }, card: null, hinted: null }) },
      restoreHint(key) { put({ suggest: { ...get().suggest, never: get().suggest.never.filter((x) => x !== key) } }) },
      simMeeting() {
        set({ dismissed: get().dismissed.filter((x) => x !== 'meet') })
        const s = get()
        if (!s.suggest.on) return ui({ msg: 'Suggestions are off, so nothing appears.' })
        if (s.suggest.never.includes('meet')) return ui({ msg: 'You asked not to be offered this. Allow it again below.' })
        if (s.active === 'meeting') return ui({ msg: 'Meeting mode is already active, so there is nothing to suggest.' })
        ui({ msg: 'A sample suggestion is on screen.' })
        get().hint('meet')
      },
      simBreak() {
        const m = get().brk || 25
        useNotify.getState().deliver({ app: 'system', type: 'info', title: 'Time for a short break', body: `You asked for a reminder every ${m} minutes. Nothing is paused.`, detail: 'Simulated reminder' })
        say('Time for a short break', 'Simulated reminder. Nothing is paused or locked.', 'mint')
      },
      // Presenting (Meeting): previews are hidden by the mode; this only tells the Spine and Focus text.
      present(on) {
        const s = get(), n = useNotify.getState()
        if (on) {
          const hidden = useShell.getState().sets[useShell.getState().current].filter((w) => w.min).map((w) => appName(w.app))
          if (n.rules.previews) n.setRule({ previews: false })
          put({ presenting: s.presenting ?? { layout: 'Present', hidden }, hid: s.hid || n.rules.previews })
        } else {
          if (s.hid) n.setRule({ previews: true })
          put({ presenting: null, hid: false })
        }
      },

      // Sign out, restart or a visit: nothing keeps running, nothing resumes by itself.
      idle() {
        stop('run'); stop('card')
        const r = get().run
        set({ rev: null, draft: null, card: null, run: r?.state === 'running' ? { ...r, state: 'interrupted' } : r?.state === 'done' ? null : r, ui: { ...get().ui, confirm: null, msg: '', page: get().ui.page === 'edit' ? 'home' : get().ui.page } })
      },
      // A guest or safe visit starts with no active mode. set, not put: nothing from a visit is ever saved.
      visit() {
        stop('run'); stop('card')
        own ??= dataOf(get())
        const d = defaultData(true)
        set({ ...d, rev: null, run: null, undoable: null, draft: null, card: null, hinted: null, ui: uiOf(d) })
      },
      leave() {
        if (!own) return
        stop('run'); stop('card')
        const d = own
        own = null
        set({ ...d, rev: null, run: null, undoable: null, draft: null, card: null, hinted: null, ui: uiOf(d) })
      },
      reset() {
        stop('run'); stop('card')
        const visit = deps.visiting()
        if (!visit) {
          own = null
          if (get().persist) { try { storage?.removeItem(KEY) } catch { /* blocked */ } saved = serializeModes(defaultData()) }
        }
        const d = defaultData(visit)
        set({ ...d, rev: null, run: null, undoable: null, draft: null, card: null, hinted: null, dismissed: [], ui: uiOf(d) })
      },
      // A scene writes nothing; null is the person's own data. Its view states arrive with the scenes.
      load(scene) {
        stop('run'); stop('card')
        const d = scene === null ? (own ? defaultData(true) : stored() ?? defaultData()) : defaultData(scene === 'startup')
        set({ ...d, rev: null, run: null, undoable: null, draft: null, card: null, hinted: null, dismissed: [], ui: uiOf(d), persist: scene === null })
        if (scene === null) return
        // Scenes only show a state: persist is off, so none of this is written.
        const g = get()
        if (scene === 'modes') ui({ sel: 'developer', page: 'home', step: 0 })
        if (scene === 'modeSuggestions') ui({ sel: 'study', page: 'suggest', step: 0 })
        if (scene === 'modeBuilder') { g.newDraft(); g.field('name', 'Evening Reading'); g.field('desc', 'Papers and notes after dinner.') }
        if (scene === 'modeReview') g.review('study')
        if (scene === 'modeSwitcher') set({ previous: 'study' })
        if (scene === 'modeSuggest') g.hint('study')
        if (scene === 'modeMeeting') {
          const t = byId('meeting')
          if (!t) return
          set({ active: 'meeting', previous: 'developer', hid: true, startedFocus: true, allowBy: t.name, presenting: { layout: 'Present', hidden: ['Code', 'Browser', 'Terminal'] } })
          useQuick.setState({ focus: true, focusPreset: 'custom', focusMin: t.focusMin })
        }
      },
    }
  })
}

export const useModes = createModesStore(appScheduler, browserStorage())
// Opening a workspace may offer a mode. Offering is all it does.
useShell.subscribe((s, prev) => { if (s.current !== prev.current) useModes.getState().hint(s.current) })
registerModeUndo((entry) => useModes.getState().undoEntry(entry))

/** Opens what a row or button points to. Closes no layer: the caller does that when it must. */
export function openTarget(act: string, v: unknown) {
  const sh = useShell.getState()
  if (act === 'store') { useSoftware.getState().openStore({ tab: 'discover', app: String(v).replace(/^x-/, '') as SoftId }); sh.open('store') }
  else if (act === 'hub') useAgents.getState().openHub('detail', v as AgentId)
  else if (act === 'memory') useMemory.getState().show({ section: (typeof v === 'string' ? v : 'sources') as 'sources' })
  else if (act === 'notePrefs') { useNotify.getState().setView('prefs', 'general'); sh.setPanel('notify') }
  else if (act === 'capture') useModes.getState().capture()
}

/** A blocked row's fix, or a note's action in the review: opens its target and closes the review. */
export function fix(act: string, v: unknown, modeId: string) {
  const m = useModes.getState()
  if (act === 'important') return useNotify.getState().setRule({ important: true })
  if (act === 'display') return m.toggleDisplay()
  if (act === 'allowAgent') return m.letAgents()
  m.closeReview()
  if (act === 'edit') { const o = v as { id?: string; step?: number } | null; m.editMode(o?.id ?? modeId, o?.step ?? 0); useShell.getState().open('modes') }
  else openTarget(act, v)
}
