import { create } from 'zustand'
import type { Scheduler } from '../../sim/scheduler'
import { SPACE_IDS } from '../../shell/fixtures'
import { appScheduler, registerPlaceable, useShell } from '../../store/shell'
import { registerUndo, type UndoResult } from '../../store/undo'
import { useHistory } from '../history/store'
import { useNotify } from '../notify/store'
import { online, useQuick } from '../quick/store'
import { useSession } from '../session/store'
import { cancel, defaultData, parseSoftware, permRows, serializeSoftware, start, tick, toggleLauncherPin, togglePerm, togglePin, toggleSource, uninstall, type Job, type SwData } from './engine'
import { CATALOG, SOFT_IDS, SOURCES, type Category, type PermKey, type SoftId, type SourceId } from './fixtures'

const KEY = 'mosaic.software.v1'
const TICK_MS = 260
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type Tab = 'discover' | 'installed' | 'updates' | 'permissions' | 'sources'
export type Sheet = null | { kind: 'install' | 'remove'; id: SoftId } | { kind: 'restart' | 'reset' }
export type View = { tab: Tab; app: SoftId | null; cat: Category | null; q: string; status: 'any' | 'installed' | 'available'; fcat: Category | null; filter: 'all' | 'running' | 'recent' | 'system'; perm: SoftId | null; sheet: Sheet }
export type SoftwareState = SwData & { view: View; persist: boolean }
type Actions = {
  load(scene: string | null): void
  show(patch: Partial<View>): void
  openStore(patch?: Partial<View>): void
  install(id: SoftId): void
  update(id: SoftId): void
  updateAll(): void
  cancel(id: SoftId): void
  uninstall(id: SoftId): void
  open(id: SoftId): void
  reopen(id: SoftId): void
  close(id: SoftId): void
  pin(id: SoftId): void
  launcherPin(id: SoftId): void
  perm(id: SoftId, key: PermKey): void
  restorePerm(id: SoftId, key: PermKey, off: boolean): UndoResult
  source(id: SourceId): void
  idle(): void
  visit(): void
  leave(): void
  restarted(): void
  reset(): void
}

const VIEW: View = { tab: 'discover', app: null, cat: null, q: '', status: 'any', fcat: null, filter: 'all', perm: null, sheet: null }
const SCENES: Record<string, Partial<View>> = {
  store: {},
  storeDetail: { app: 'blender' },
  storeInstall: { app: 'obsidian', sheet: { kind: 'install', id: 'obsidian' } },
  storeInstalled: { tab: 'installed' },
  storeUpdates: { tab: 'updates' },
  storePerms: { tab: 'permissions', perm: 'firefox' },
  storeSources: { tab: 'sources' },
}

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
const without = <T>(map: Partial<Record<SoftId, T>>, id: SoftId) => { const out = { ...map }; delete out[id]; return out }
export const isRunning = (sets: ReturnType<typeof useShell.getState>['sets'], id: SoftId) => Object.values(sets).some((l) => l.some((w) => w.app === `x-${id}`))
const running = (id: SoftId) => isRunning(useShell.getState().sets, id)
const record = (title: string, detail: string, before: string, after: string, why: string) =>
  useHistory.getState().record({ cat: 'Software', title, detail, before, after, can: false, why })
const say = (title: string, body: string, tone: 'mint' | 'amb') => useShell.getState().say(title, body, tone)
// Opening a window from here also puts away the panel and toast over it.
const front = (app: 'store' | `x-${SoftId}`) => { const sh = useShell.getState(); sh.open(app); sh.setPanel(null); sh.closeToast() }
function closeWindows(gone: (id: SoftId) => boolean) {
  for (const space of SPACE_IDS)
    for (const { app } of useShell.getState().sets[space])
      if (app.startsWith('x-') && gone(app.slice(2) as SoftId)) useShell.getState().close(app, space)
}

/** `online` and `visiting` are read at call time so tests can pass their own. */
export function createSoftwareStore(
  scheduler: Scheduler,
  storage?: Storage_,
  deps = { online: () => online(useQuick.getState()), visiting: () => !!useSession.getState().mode },
) {
  const timers = new Map<SoftId, number>()
  const stop = (id: SoftId) => { const t = timers.get(id); if (t !== undefined) scheduler.cancel(t); timers.delete(id) }
  const stopAll = () => [...timers.keys()].forEach(stop)
  let saved = ''
  let own: SwData | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return parseSoftware(storage?.getItem(KEY) ?? null) } catch { return null } }

  return create<SoftwareState & Actions>()((set, get) => {
    const put = (p: Partial<SoftwareState>) => {
      set(p)
      if (!get().persist || own || deps.visiting() || !storage) return
      const text = serializeSoftware(get())
      if (text === saved) return
      try { storage.setItem(KEY, text); saved = text } catch { /* storage blocked: it still works for this session */ }
    }
    const show = (patch: Partial<View>) => set({ view: { ...get().view, ...patch } })
    const later = (id: SoftId) => { stop(id); timers.set(id, scheduler.after(TICK_MS, () => { timers.delete(id); step(id) })) }

    const step = (id: SoftId) => {
      const s = get(), job = s.jobs[id], c = CATALOG[id]
      if (!job) return
      const { data, result } = tick(s, id, deps.online())
      if (!result) { put(data); return later(id) }
      const notify = useNotify.getState().deliver
      if (!result.ok) {
        put(data)
        record(`${result.type === 'install' ? 'Install' : 'Update'} failed: ${c.name}`, result.error, 'Unchanged', 'Unchanged', 'Nothing changed. Retry from Software Center.')
        notify({ app: 'software', type: 'error', title: `${c.name}: ${result.type} failed`, body: result.error, action: 'Open Software Center', dest: { store: result.type === 'install' ? 'discover' : 'updates' } })
        return
      }
      if (result.type === 'install') {
        put(data)
        record(`Installed ${c.name}`, `${c.ver} · simulated`, 'Not installed', 'Installed', 'Uninstall it from Software Center.')
        notify({ app: 'software', type: 'success', title: `${c.name} installed`, body: 'Simulated. Open it from Software Center or the launcher.', action: 'Open Software Center', dest: { store: 'installed' } })
        return
      }
      const was = s.apps[id]!.ver, next = c.next! // an update job only exists for an installed app with a newer version
      put(running(id) ? { ...data, stale: { ...data.stale, [id]: `Updated. Reopen to use ${next}.` } } : data)
      record(`Updated ${c.name}`, `${was} → ${next} · simulated`, was, next, 'This prototype does not roll updates back.')
      notify(c.restart
        ? { app: 'system', type: 'warning', priority: 'important', title: `Restart to finish updating ${c.name}`, body: 'The new version is used after a restart (simulated).', action: 'View updates', dest: { store: 'updates' } }
        : { app: 'software', type: 'task', priority: 'background', title: `${c.name} updated`, body: `Now ${next} · simulated`, action: 'View updates', dest: { store: 'updates' } })
    }

    const begin = (id: SoftId, type: Job['type']) => {
      const s = get()
      const next = start(s, id, type, deps.online())
      if (next === s) return // already running or not allowed: a second press adds nothing
      put({ ...next, view: { ...s.view, sheet: null } })
      if (next.jobs[id]) later(id)
    }

    return {
      ...(stored() ?? defaultData()), view: VIEW, persist: true,
      load(scene) {
        stopAll()
        own = null
        set({ ...((scene === null && stored()) || defaultData()), view: { ...VIEW, ...(scene === null ? {} : SCENES[scene]) }, persist: scene === null })
      },
      // Going back from an app's page ends its "just installed" mark.
      show: (patch) => { if (patch.app === null) set({ fresh: {} }); show(patch) },
      openStore(patch) {
        show({ app: null, q: '', cat: null, sheet: null, ...patch })
        front('store')
      },
      install: (id) => begin(id, 'install'),
      update: (id) => begin(id, 'update'),
      updateAll: () => SOFT_IDS.forEach((id) => begin(id, 'update')),
      cancel(id) {
        stop(id)
        put(cancel(get(), id))
      },
      uninstall(id) {
        const s = get(), st = s.apps[id]
        const next = uninstall(s, id)
        show({ sheet: null })
        if (!st || next === s) return
        stop(id)
        put({ ...next, view: get().view })
        record(`Uninstalled ${CATALOG[id].name}`, `${st.ver} · simulated`, 'Installed', 'Not installed', 'Install it again from Software Center. Pins and permission choices are not kept.')
      },
      open(id) {
        const s = get(), st = s.apps[id]
        if (!st || CATALOG[id].noOpen) return
        const clock = s.clock + 1
        put({ clock, fresh: without(s.fresh, id), stale: running(id) ? s.stale : without(s.stale, id), apps: { ...s.apps, [id]: { ...st, used: 'Just now', recent: clock } } })
        front(`x-${id}`)
      },
      reopen(id) {
        put({ stale: without(get().stale, id) })
        say(`${CATALOG[id].name} reopened`, 'Simulated restart of the application.', 'mint')
      },
      close(id) {
        put({ stale: without(get().stale, id) })
        closeWindows((x) => x === id)
      },
      pin(id) {
        const next = togglePin(get(), id)
        if (next === 'full') return say('The Spine is full', 'It holds four pinned applications. Unpin one first.', 'amb')
        put(next)
      },
      launcherPin: (id) => put(toggleLauncherPin(get(), id)),
      perm(id, key) {
        const s = get()
        const next = togglePerm(s, id, key)
        if (next === s) return
        const was = !!s.apps[id]!.off[key]
        const label = permRows(id, s.apps[id]).find((r) => r.key === key)!.name
        put(key !== 'background' && running(id) ? { ...next, stale: { ...next.stale, [id]: 'Permission changed. Reopen to apply it.' } } : next)
        useHistory.getState().record({ cat: 'Software', title: `${was ? 'Allowed' : 'Blocked'} ${label.toLowerCase()} for ${CATALOG[id].name}`, detail: 'Application permission · simulated', before: was ? 'Blocked' : 'Allowed', after: was ? 'Allowed' : 'Blocked', can: true, why: 'Undo restores the previous setting.', data: { kind: 'perm', app: id, key, off: was } })
      },
      restorePerm(id, key, off) {
        const s = get(), st = s.apps[id]
        if (!st) return { ok: false, error: `${CATALOG[id].name} is no longer installed.` }
        put({ apps: { ...s.apps, [id]: { ...st, off: { ...st.off, [key]: off } } } })
        return { ok: true }
      },
      source(id) {
        const s = get()
        const next = toggleSource(s, id)
        SOFT_IDS.filter((app) => s.jobs[app] && !next.jobs[app]).forEach(stop)
        put(next)
        const on = next.src[id]
        record(`${on ? 'Enabled' : 'Disabled'} ${SOURCES.find((x) => x.id === id)!.name}`, 'Software source · simulated', on ? 'Disabled' : 'Enabled', on ? 'Enabled' : 'Disabled', 'Change it again in Software Center, Sources.')
      },
      // Sign out, restart or a visit: nothing keeps downloading.
      idle() {
        stopAll()
        put({ jobs: {}, view: { ...get().view, sheet: null } })
      },
      // A guest or safe visit starts from the sample apps. set, not put: nothing from a visit is ever saved.
      visit() {
        stopAll()
        const { apps, src, jobs, fail, done, fresh, stale, tried, restart, clock } = get()
        own ??= { apps, src, jobs, fail, done, fresh, stale, tried, restart, clock }
        set({ ...defaultData(), view: VIEW })
      },
      leave() {
        if (!own) return
        stopAll() // a job started in the visit must not land in the person's data
        set({ ...own, jobs: {}, view: VIEW })
        own = null
      },
      restarted: () => put({ restart: false, stale: {} }),
      reset() {
        stopAll()
        // A reset during a visit resets only the visit: the person's saved data and `own` stay.
        if (!deps.visiting()) {
          own = null
          if (get().persist) { try { storage?.removeItem(KEY) } catch { /* blocked */ } saved = '' }
        }
        set({ ...defaultData(), view: { ...VIEW, tab: 'sources' } })
        closeWindows(() => true)
        say('Software demo data reset', 'Sample applications, pins, permissions and sources are restored.', 'mint')
      },
    }
  })
}

export const useSoftware = createSoftwareStore(appScheduler, browserStorage())

registerUndo('perm', (d) => useSoftware.getState().restorePerm(d.app, d.key, d.off))
registerPlaceable((app) => !app.startsWith('x-') || !!useSoftware.getState().apps[app.slice(2) as SoftId])

/** No window may outlive its app: a saved layout, snapshot or layout Undo can ask for one. Returns the unsubscribe. */
export function watchWindows(): () => void {
  const sweep = () => closeWindows((id) => !useSoftware.getState().apps[id])
  const stops = [useShell.subscribe(sweep), useSoftware.subscribe(sweep)]
  sweep()
  return () => stops.forEach((s) => s())
}
