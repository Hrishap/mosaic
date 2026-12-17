import { create } from 'zustand'
import { useAgents } from '../agents/store'
import { appScheduler, useShell } from '../../store/shell'
import type { Scheduler } from '../../sim/scheduler'
import { useAI } from '../ai/store'
import { useQuick } from '../quick/store'
import { useSession } from '../session/store'
import { useMemory } from '../memory/store'
import { useRooms } from '../rooms/store'
import { useSoftware, type Tab } from '../software/store'
import { add, BANNER_MS, BANNERS, canSnooze, CAP, clear, DEFAULT_RULES, held, isAsk, parseNotify, quietNow, restore, serializeNotify, SNOOZE_MS, unread, type AppKey, type AppRule, type Dest, type Note, type Rules, type Snooze } from './engine'
import { samples } from './fixtures'

const KEY = 'mosaic.notify.v1'
const HOUR = 14 // the demo clock reads 14:20
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type Spec = Partial<Omit<Note, 'id' | 'order' | 'canSnooze'>> & Pick<Note, 'app' | 'title' | 'body'>
export type NotifyState = {
  list: Note[]; seq: number; rules: Rules; banners: string[]; trash: Note[]; kept: boolean
  view: 'list' | 'prefs'; tab: 'general' | 'apps' | 'focus'; open: Record<string, boolean>; exp: Record<string, boolean>; snoozing: string | null
  offer: string | null; focus: boolean; persist: boolean
}
type Actions = {
  load(scene: string | null): void
  deliver(spec: Spec): string | null
  arrive(): void
  resolve(id: string, answer: string): void
  dropSessions(): void
  go(id: string): void
  dismiss(id: string): void
  hideBanner(id: string): void
  clearAll(): void
  clearGroup(ids: string[]): void
  restore(): void
  readAll(): void
  expand(id: string): void
  group(key: string, open: boolean): void
  askSnooze(id: string): void
  snooze(id: string, how: Exclude<Snooze, ''>): void
  wake(id: string): void
  setView(view: 'list' | 'prefs', tab?: NotifyState['tab']): void
  setRule(patch: Partial<Rules>): void
  setApp(app: AppKey, patch: AppRule): void
  setFocus(on: boolean): number
  idle(): void
  visit(): void
  leave(): void
  reset(): void
}

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
const fresh = (): Pick<NotifyState, 'list' | 'seq' | 'rules' | 'banners' | 'trash' | 'kept' | 'view' | 'tab' | 'open' | 'exp' | 'snoozing' | 'offer'> =>
  ({ list: samples(), seq: 200, rules: DEFAULT_RULES, banners: [], trash: [], kept: false, view: 'list', tab: 'general', open: {}, exp: {}, snoozing: null, offer: null })

/** `phase` and `visiting` are read at call time so the store never imports the session at load. */
export function createNotifyStore(scheduler: Scheduler, storage?: Storage_, phase: () => string = () => useSession.getState().phase, visiting: () => boolean = () => !!useSession.getState().mode) {
  const timers = new Map<string, number>()
  const stop = (k: string) => { const t = timers.get(k); if (t !== undefined) scheduler.cancel(t); timers.delete(k) }
  let saved = ''
  let own: Pick<NotifyState, 'list' | 'seq' | 'rules' | 'focus'> | null = null // the person's own, while a guest or safe visit lasts
  return create<NotifyState & Actions>()((set, get) => {
    const base = (() => {
      const r = parseNotify(storage?.getItem(KEY) ?? null)
      return r ? { ...fresh(), list: r.list, seq: r.seq, rules: r.rules } : fresh()
    })()
    const put = (p: Partial<NotifyState>) => {
      set(p)
      const s = get()
      if (!s.persist || visiting() || !storage) return
      const text = serializeNotify({ list: s.list, seq: s.seq, rules: s.rules })
      if (text === saved) return
      try { storage.setItem(KEY, text); saved = text } catch { /* storage blocked: it still works for this session */ }
    }
    const dropBanners = (ids: string[]) => { ids.forEach((i) => stop('bn-' + i)); return get().banners.filter((b) => !ids.includes(b)) }
    const showBanner = (n: Note) => {
      const s = get()
      const banners = [n.id, ...s.banners.filter((b) => b !== n.id)].slice(0, BANNERS)
      s.banners.filter((b) => !banners.includes(b)).forEach((b) => stop('bn-' + b))
      if (s.rules.keep === 'temp' && !isAsk(n) && n.priority !== 'critical') { stop('bn-' + n.id); timers.set('bn-' + n.id, scheduler.after(BANNER_MS, () => { timers.delete('bn-' + n.id); set({ banners: get().banners.filter((b) => b !== n.id) }) })) }
      return banners
    }
    const bannerOk = (n: Note, r: Rules) => r.banners && r.apps[n.app]?.banner !== false && !n.held && n.priority !== 'background'
    const mark = (id: string, more: Partial<Note>) => get().list.map((n) => (n.id === id ? { ...n, ...more } : n))
    return {
      ...base, focus: false, persist: true,
      load(scene) {
        timers.forEach((_, k) => stop(k))
        set({ ...fresh(), persist: scene === null })
        if (scene === null) { const r = parseNotify(storage?.getItem(KEY) ?? null); if (r) set({ list: r.list, seq: r.seq, rules: r.rules }) }
        if (scene === 'banner') set({ banners: ['ag-folder', 'term-tests'] })
        if (scene === 'noteempty') set({ list: [] })
        if (scene === 'notify' || scene === 'noteexpanded') set({ view: 'list' })
        if (scene === 'noteprefs') set({ view: 'prefs' })
        if (scene === 'noteexpanded') set({ exp: { 'term-tests': true }, rules: { ...DEFAULT_RULES, group: 'time' }, list: get().list.map((n) => (n.id === 'term-tests' ? { ...n, order: 130 } : n)) })
        if (scene === 'modeoffer') set({ offer: 'Developer' })
      },
      deliver(spec) {
        const s = get()
        if (!s.rules.on || s.rules.apps[spec.app]?.on === false) return null
        const seq = s.seq + 1
        const n: Note = { id: 'n' + seq, order: seq, time: '14:20', read: false, detail: 'Simulated event', priority: 'normal', type: 'info', action: '', dest: {}, ...spec, canSnooze: false }
        n.canSnooze = canSnooze(n)
        n.held = held(n, s.rules, s.focus, quietNow(s.rules, HOUR))
        const away = phase() !== 'desktop'
        if (away && isAsk(n)) n.away = true
        const show = !away && bannerOk(n, s.rules)
        const list = add(s.list, n, CAP)
        const banners = show ? showBanner(n) : s.banners
        put({ list, seq, banners: banners.filter((b) => list.some((x) => x.id === b)) })
        return n.id
      },
      // Back on the desktop: approvals that came in while away show once as banners. They still wait for an answer.
      arrive() {
        const s = get()
        const ask = s.list.filter((n) => n.away && !n.resolved)
        if (!ask.length) return
        let banners = s.banners
        for (const n of ask) if (bannerOk(n, s.rules)) { banners = [n.id, ...banners.filter((b) => b !== n.id)].slice(0, BANNERS) }
        put({ list: s.list.map((n) => (n.away ? { ...n, away: false } : n)), banners })
      },
      resolve(id, answer) {
        const n = get().list.find((x) => x.id === id)
        if (!n || n.resolved) return
        put({ list: mark(id, { resolved: answer, read: true }), banners: dropBanners([id]) })
      },
      // Agent demo reset: its sessions are gone, so nothing may lead to them.
      dropSessions() {
        const mine = (n: Note) => !!n.dest.session
        put({ list: get().list.filter((n) => !mine(n)), trash: get().trash.filter((n) => !mine(n)), banners: dropBanners(get().list.filter(mine).map((n) => n.id)) })
      },
      go(id) {
        const n = get().list.find((x) => x.id === id)
        if (!n) return
        put({ list: mark(id, { read: true }), banners: dropBanners([id]), snoozing: null })
        const sh = useShell.getState(), d: Dest = n.dest
        sh.setPanel(null)
        if (d.layer === 'command') {
          if (n.resolved) return sh.open('ledger')
          if (d.ai === 'organize') useAI.getState().load('organize')
          return sh.setLayer('command')
        }
        if (d.store) return useSoftware.getState().openStore({ tab: d.store as Tab }) // stored text: an unknown tab shows Sources
        if (d.quick) { useQuick.getState().setView('bt'); return sh.setPanel('control') }
        if (d.app === 'hub') {
          useAgents.getState().openHub()
          if (d.sheet === 'grant' && !n.resolved) useAgents.getState().ask({ kind: 'grant', agent: 'claude' })
          return
        }
        if (d.app === 'agent') {
          const a = useAgents.getState()
          if (!a.sessions.some((q) => q.id === d.session)) return a.openHub() // trimmed or cleared since
          return a.openSession(d.session!, n.type === 'approval' && !n.resolved)
        }
        if (d.app === 'memory') return useMemory.getState().show()
        if (d.app === 'room') {
          const ask = n.type === 'approval' && !n.resolved
          useRooms.getState().open(d.room ?? '', { tab: d.tab, file: d.file, task: n.type === 'approval' ? undefined : d.task })
          if (ask && d.room && d.task) useRooms.getState().ask(d.room, d.task)
          return
        }
        if (d.app) sh.open(d.app)
      },
      dismiss(id) {
        const n = get().list.find((x) => x.id === id)
        if (!n || isAsk(n)) return
        put({ list: get().list.filter((x) => x.id !== id), trash: [n], kept: false, banners: dropBanners([id]) })
      },
      hideBanner: (id) => put({ banners: dropBanners([id]) }),
      clearAll() { get().clearGroup(get().list.map((n) => n.id)) },
      clearGroup(ids) {
        const r = clear(get().list, ids)
        if (!r.trash.length) return
        put({ list: r.list, trash: r.trash, kept: r.kept, banners: dropBanners(r.trash.map((n) => n.id)) })
      },
      restore: () => put({ list: restore(get().list, get().trash), trash: [], kept: false }),
      readAll: () => put({ list: get().list.map((n) => (n.snooze ? n : { ...n, read: true })) }),
      expand: (id) => put({ exp: { ...get().exp, [id]: !get().exp[id] }, list: mark(id, { read: true }) }),
      group: (key, open) => set({ open: { ...get().open, [key]: open } }),
      askSnooze: (id) => set({ snoozing: get().snoozing === id ? null : id }),
      snooze(id, how) {
        const n = get().list.find((x) => x.id === id)
        if (!n || !n.canSnooze) return
        put({ list: mark(id, { snooze: how }), snoozing: null, banners: dropBanners([id]) })
        if (how === 'moment') { stop('sz-' + id); timers.set('sz-' + id, scheduler.after(SNOOZE_MS, () => get().wake(id))) }
      },
      wake(id) {
        stop('sz-' + id)
        const n = get().list.find((x) => x.id === id)
        if (!n || !n.snooze) return
        const { snooze: _s, held: _h, ...rest } = n // eslint-disable-line @typescript-eslint/no-unused-vars
        const s = get(), seq = s.seq + 1
        const back: Note = { ...rest, order: seq, read: false, held: held(rest, s.rules, s.focus, quietNow(s.rules, HOUR)) }
        const show = phase() === 'desktop' && bannerOk(back, s.rules)
        const list = [back, ...s.list.filter((x) => x.id !== id)]
        put({ list, seq, banners: show ? showBanner(back) : s.banners })
      },
      setView: (view, tab) => set({ view, ...(tab ? { tab } : {}), snoozing: null }),
      setRule(patch) {
        const rules = { ...get().rules, ...patch }
        put({ rules, ...(patch.on === false || patch.banners === false ? { banners: dropBanners(get().banners) } : {}) })
      },
      setApp(app, patch) { const r = get().rules; put({ rules: { ...r, apps: { ...r.apps, [app]: { ...r.apps[app], ...patch } } } }) },
      // Focus on or off. Ending it releases what was held and says how many.
      setFocus(on) {
        const s = get()
        if (on) { set({ focus: true, banners: dropBanners(s.banners) }); return 0 }
        const n = s.list.filter((x) => x.held).length
        put({ focus: false, list: s.list.map((x) => (x.held ? { ...x, held: false } : x)) })
        return n
      },
      // Sign out, restart or a visit: a moment-snooze returns and a session approval ends with the session.
      idle() {
        timers.forEach((_, k) => stop(k))
        put({ snoozing: null, view: 'list', banners: [], list: get().list.map((n) => (n.snooze === 'moment' ? { ...n, snooze: '' as const } : n.type === 'approval' && !n.resolved && n.dest.sheet && n.dest.sheet !== 'grant' ? { ...n, resolved: 'Session ended', read: true } : n)) })
      },
      // A guest or safe visit starts empty. set, not put: nothing from a visit is ever saved.
      visit() {
        const s = get()
        own ??= { list: s.list, seq: s.seq, rules: s.rules, focus: s.focus }
        set({ list: [], rules: DEFAULT_RULES, focus: false, banners: [], trash: [], offer: null })
      },
      leave() {
        if (!own) return
        set({ ...own, banners: [], trash: [], offer: null })
        own = null
      },
      reset() {
        own = null
        timers.forEach((_, k) => stop(k))
        try { storage?.removeItem(KEY) } catch { /* blocked */ }
        saved = ''
        set({ ...fresh(), focus: false })
      },
    }
  })
}
export const useNotify = createNotifyStore(appScheduler, browserStorage())
export const unreadCount = (s: Pick<NotifyState, 'list'>) => unread(s.list)
