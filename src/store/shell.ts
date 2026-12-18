import { create } from 'zustand'
import { LAYOUT_UNDO_NOTE } from '../features/history/engine'
import { useHistory } from '../features/history/store'
import { browserScheduler, type Scheduler } from '../sim/scheduler'
import { dropTargetAt } from '../shell/dropRects'
import { activeApp, adoptUids, applyPreset, closeApp, focusApp, linkFront, moveTo, moveToSpace, openApp, pointerDelta, resizeTo, snapGhost, toggleMax, topZ } from '../shell/engine'
import { initialShell, type DragState, type MenuState, type ShellState, type Toast } from '../shell/scenes'
import { APPS } from '../shell/apps'
import { SPACE_IDS, SPACES, type Snapshot, type SpaceId } from '../shell/fixtures'
import type { SettingsSection } from '../apps/settings/sections'
import type { AppId, Win } from '../shell/types'
import { usePreferences } from './preferences'
import { undoEntry } from './undo' // a cycle, safe because neither side calls the other while loading

type Pointer = { x: number; y: number }
type Actions = {
  open(app: AppId): void
  openSettings(section?: SettingsSection): void
  moveWindow(app: AppId, to: SpaceId): void
  askAI(app: AppId): void
  focus(app: AppId): void
  minimize(app: AppId, space?: SpaceId): void
  close(app: AppId, space?: SpaceId): void
  toggleMax(app: AppId): void
  nudge(app: AppId, dx: number, dy: number): void
  nudgeSize(app: AppId, dw: number, dh: number): void
  setSpace(id: SpaceId): void
  startDrag(app: AppId, mode: DragState['mode'], p: Pointer & { rl: number; rt: number }, scale: number): void
  moveDrag(p: Pointer): void
  endDrag(): void
  cancelDrag(): void
  setPanel(panel: ShellState['panel']): void
  setLayer(layer: ShellState['layer']): void
  openMenu(target: Omit<MenuState, 'id'>): void
  closeMenu(): void
  closeToast(): void
  holdToast(): void
  releaseToast(): void
  say(title: string, body: string, tone: string, action?: Toast['action']): void
  applyScene(state: ShellState): void
  applyPreset(kind: 'build' | 'review' | 'focus' | 'workspace' | 'roomdesk'): void
  linkFront(): void
  saveLayout(): void
  loadLayout(): void
  setLayout(space: SpaceId, wins: Win[]): void
  undoLayout(): void
  restore(space: SpaceId, idx: number): void
  saveSnapshot(space: SpaceId): void
}

const TOAST_MS = 7000
const DRAG_SLOP = 14 // stage px, as in the source: a click or a twitch can never drop a window anywhere
const STAGGER_MS = 55 // --t-stagger
const copy = (w: Win[]): Win[] => w.map((x) => ({ ...x }))
// Stacking order aside: a click only raises a window, and that must not cost the move its Undo.
const unchanged = (a: Win[], b: Win[]) => a.length === b.length && a.every((w, i) => (Object.keys(w) as (keyof Win)[]).every((k) => k === 'z' || w[k] === b[i][k]))

// The last window sent to MOSAIC AI. The AI store watches it: importing that store here would be a load-order cycle.
type Asked = { asked: { app: AppId } | null }

// Registered by the software store (importing it here would be a load-order cycle): false for an uninstalled app.
let canPlace: (app: AppId) => boolean = () => true
export function registerPlaceable(fn: (app: AppId) => boolean) {
  canPlace = fn
}

/** What a snapshot can put back now, and everything it cannot, by name. */
export function placeable(snap: Snapshot): { wins: Win[]; missing: string[] } {
  const gone = snap.wins.filter((w) => !canPlace(w.app))
  return { wins: snap.wins.filter((w) => canPlace(w.app)), missing: [...snap.missing, ...gone.map((w) => APPS[w.app].name)] }
}

export function createShellStore(scheduler: Scheduler, initial: ShellState) {
  let toastTimer = 0
  let pending: { ids: number[]; finish: () => void } | null = null // a restore still placing windows
  return create<ShellState & Asked & Actions>()((set, get) => {
    // Every action reads the windows through here, so a pending restore lands whole first and its timers cannot revert the action.
    const wins = (space = get().current) => {
      endRestore(true)
      return get().sets[space]
    }
    const setWins = (w: Win[], extra: Partial<ShellState> = {}, space = get().current) =>
      set((s) => ({ sets: { ...s.sets, [space]: w }, ...extra }))
    const clearDrag = { drag: null, ghost: null }
    const expire = (toast: ShellState['toast']) => {
      scheduler.cancel(toastTimer)
      toastTimer = scheduler.after(TOAST_MS, () => {
        if (get().toast === toast) set({ toast: null })
      })
    }
    // A newer action never leaves a restore half placed: its timers are cancelled and the snapshot lands whole (or is dropped for undo).
    const endRestore = (land: boolean) => {
      const p = pending
      pending = null
      if (!p) return
      p.ids.forEach((id) => scheduler.cancel(id))
      if (land) p.finish()
    }
    const rearrange = (next: (w: Win[]) => Win[]) => {
      const space = get().current
      const before = copy(wins())
      setWins(next(wins()), { undo: { space, wins: before } })
    }
    return {
      ...initial,
      asked: null,
      // Opening a new window, closing, moving and switching drop the arrangement undo: it would otherwise drop or resurrect windows unseen.
      open(app) {
        const before = wins()
        setWins(openApp(before, app), before.some((w) => w.app === app) ? { layer: null } : { undo: null, layer: null })
      },
      openSettings(section) {
        if (section) set({ settings: section })
        get().open('settings')
      },
      moveWindow(app, to) {
        get().cancelDrag() // puts a dragged window back on its original frame before it leaves
        endRestore(true)
        const { sets, current } = get()
        const next = moveToSpace(sets, app, current, to)
        if (next) {
          const arrange = get().undo
          set({ sets: next, undo: null })
          const run = () => {
            get().cancelDrag() // a held tab must not carry on over the restored frames
            endRestore(true)
            const now = get()
            if (!unchanged(now.sets[current], next[current]) || !unchanged(now.sets[to], next[to]))
              return now.say('Not undone', `${SPACES[current].name} or ${SPACES[to].name} has changed since the move.`, 'neutral')
            // The arrange undo returns only where the move happened: switching workspace would have dropped it anyway.
            set({ sets: { ...now.sets, [current]: sets[current], [to]: sets[to] }, ...(now.current === current ? { undo: arrange } : {}) })
            now.say('Move undone', `${APPS[app].name} is back in ${SPACES[current].name}.`, 'mint')
          }
          get().say(`Moved ${APPS[app].name} to ${SPACES[to].name}`, 'It is waiting there. Switch workspaces with the tabs at the bottom.', 'mint', { label: 'Undo', run })
        } else if (to !== current && sets[to].some((w) => w.app === app)) {
          get().say(`${APPS[app].name} is already open in ${SPACES[to].name}`, 'A workspace keeps one window per app. Close the other one first.', 'amb')
        }
      },
      // Read-only context: setLayer puts a dragged window back on its original frame, so nothing moves.
      askAI(app) {
        get().setLayer('command')
        set({ asked: { app } })
      },
      focus: (app) => setWins(focusApp(wins(), app)),
      minimize: (app, space) => setWins(wins(space).map((w) => (w.app === app ? { ...w, min: true } : w)), {}, space),
      close(app, space = get().current) {
        if (space === get().current && get().drag?.ids.includes(app)) get().cancelDrag()
        setWins(closeApp(wins(space), app), { undo: null }, space)
      },
      toggleMax: (app) => setWins(toggleMax(wins(), app)),
      nudge(app, dx, dy) {
        const me = wins().find((w) => w.app === app)
        if (get().drag || !me || me.max) return
        setWins(wins().map((w) => (w === me || (me.group && w.group === me.group) ? { ...w, ...moveTo(w, dx, dy) } : w)))
      },
      nudgeSize(app, dw, dh) {
        if (get().drag) return
        setWins(wins().map((w) => (w.app === app ? { ...w, max: false, ...resizeTo(w, 'se', dw, dh) } : w)))
      },
      setSpace(id) {
        endRestore(true)
        set({ current: id, ...clearDrag, menu: null, layer: null, undo: null })
      },
      startDrag(app, mode, p, scale) {
        if (get().drag) return // a second pointer must not overwrite the originals
        const me = wins().find((w) => w.app === app)
        if (!me) return
        if (mode === 'move' && me.max) return get().focus(app)
        const ids = mode === 'move' && me.group ? wins().filter((w) => w.group === me.group).map((w) => w.app) : [app]
        const orig: DragState['orig'] = {}
        for (const w of wins()) if (ids.includes(w.app)) orig[w.app] = { x: w.x, y: w.y, w: w.w, h: w.h, max: w.max }
        const z = topZ(wins())
        setWins(wins().map((w) => (w.app === app ? { ...w, z } : w)), {
          drag: { app, mode, ids, orig, sx: p.x, sy: p.y, scale, rl: p.rl, rt: p.rt, go: false, over: null },
          ghost: null,
          panel: null,
        })
      },
      moveDrag(p) {
        const d = get().drag
        if (!d) return
        const dx = pointerDelta(p.x, d.sx, d.scale)
        const dy = pointerDelta(p.y, d.sy, d.scale)
        const next = wins().map((w) => {
          const o = d.orig[w.app]
          if (!o) return w
          return d.mode === 'move' ? { ...w, ...moveTo(o, dx, dy) } : { ...w, max: false, ...resizeTo(o, d.mode, dx, dy) }
        })
        const single = d.mode === 'move' && d.ids.length === 1
        const go = d.go || Math.abs(dx) + Math.abs(dy) > DRAG_SLOP
        const px = (p.x - d.rl) / d.scale - 68
        const py = (p.y - d.rt) / d.scale
        const over = single && go ? dropTargetAt(get().current, d.app, px, py) : null
        setWins(next, { drag: { ...d, go, over }, ghost: single && !over && usePreferences.getState().snap === 'on' ? snapGhost(px, py) : null })
      },
      endDrag() {
        const { drag, ghost } = get()
        if (!drag) return
        if (drag.over === 'ai') return get().askAI(drag.app)
        if (drag.over) return get().moveWindow(drag.app, drag.over)
        setWins(wins().map((w) => (ghost && w.app === drag.app ? { ...w, ...ghost } : w)), clearDrag)
      },
      cancelDrag() {
        const d = get().drag
        if (!d) return
        setWins(wins().map((w) => (d.orig[w.app] ? { ...w, ...d.orig[w.app] } : w)), clearDrag)
      },
      setPanel: (panel) => set(panel ? { panel, layer: null } : { panel }),
      setLayer(layer) {
        get().cancelDrag()
        set({ layer, menu: null, panel: null })
      },
      openMenu: (t) => set((s) => ({ menu: { ...t, id: (s.menu?.id ?? 0) + 1 }, toast: null })),
      closeMenu: () => set({ menu: null }),
      closeToast: () => set({ toast: null }),
      // Only a toast with an action is held: its button must not vanish while focused.
      holdToast() {
        if (get().toast?.action) scheduler.cancel(toastTimer)
      },
      releaseToast() {
        const t = get().toast
        if (t?.action) expire(t)
      },
      say(title, body, tone, action) {
        const toast = { title, body, tone, action }
        set({ toast })
        expire(toast)
      },
      applyScene(state) {
        endRestore(false)
        // Also runs on first load: a window already mounted keeps its uid, so a scene never remounts it.
        const { sets } = get()
        set({ ...state, sets: Object.fromEntries(SPACE_IDS.map((id) => [id, adoptUids(state.sets[id], id, sets)])) as ShellState['sets'] })
      },
      applyPreset(kind) {
        const before = wins()
        const after = applyPreset(kind, before)
        const hid = after.filter((w) => w.min && !before.some((b) => b.app === w.app && b.min)).map((w) => APPS[w.app].name)
        rearrange(() => after)
        const name = kind[0].toUpperCase() + kind.slice(1)
        get().say(
          `${name} layout applied`,
          hid.length
            ? `${hid.join(', ')} ${hid.length === 1 ? 'was' : 'were'} minimized. Open ${hid.length === 1 ? 'it' : 'them'} again from the Spine.`
            : 'Every open window has a place in this layout.',
          'mint',
        )
      },
      linkFront() {
        const before = wins()
        const next = linkFront(before)
        if (next === before) return
        rearrange(() => next)
        const front = activeApp(before) // linkFront changed something, so there is a front window
        const linked = next.some((w) => w.app === front && w.group !== null)
        get().say(linked ? 'Windows linked' : 'Windows unlinked', linked ? 'The two front windows now move together.' : 'The windows move on their own again.', 'mint')
      },
      saveLayout() {
        set({ saved: { space: get().current, wins: copy(wins()) } })
        get().say('Layout saved', `Saved for ${SPACES[get().current].name}. Simulated: kept in memory only, nothing is written to disk.`, 'mint')
      },
      loadLayout() {
        const s = get().saved
        if (s && s.space === get().current) rearrange(() => adoptUids(s.wins, s.space, get().sets))
      },
      setLayout(space, next) {
        if (space === get().current) get().cancelDrag() // a live drag must not move the new frames
        endRestore(true)
        setWins(adoptUids(next, space, get().sets), { undo: null }, space)
      },
      undoLayout() {
        const u = get().undo
        if (!u) return
        endRestore(false)
        set((s) => ({ sets: { ...s.sets, [u.space]: adoptUids(u.wins, u.space, s.sets) }, undo: null, ...clearDrag }))
        get().say('Layout undone', 'The previous window layout is back.', 'mint')
      },
      restore(space, idx) {
        const snap = get().snaps[space][idx]
        if (!snap) return
        endRestore(true)
        const prev = copy(get().sets[space])
        const { wins: back, missing } = placeable(snap)
        const final = adoptUids(back, space, get().sets)
        const ids: number[] = []
        const put = (n: number) =>
          set((s) => {
            const w = s.sets[space]
            const f = final[n]
            const has = w.some((x) => x.app === f.app)
            return { sets: { ...s.sets, [space]: has ? w.map((x) => (x.app === f.app ? { ...f } : x)) : [...w, { ...f }] } }
          })
        pending = {
          ids,
          finish: () => set((s) => ({ sets: { ...s.sets, [space]: copy(final) } })),
        }
        // Windows the snapshot lacks leave now; the rest take their snapshot frame one by one.
        set((s) => ({ current: space, panel: null, menu: null, ...clearDrag, layer: null, undo: null, sets: { ...s.sets, [space]: s.sets[space].filter((x) => final.some((f) => f.app === x.app)) } }))
        final.forEach((_, n) => {
          if (n === 0) put(0)
          else ids.push(scheduler.after(n * STAGGER_MS, () => put(n)))
        })
        ids.push(scheduler.after(Math.max(0, final.length - 1) * STAGGER_MS, () => endRestore(true)))
        const gap = missing.length
        const entry = useHistory.getState().record({
          cat: 'Workspace',
          title: `Restored “${snap.name}”`,
          detail: `${final.length} windows${gap ? `, ${gap} missing` : ''}`,
          before: `${prev.length} windows in the previous layout`,
          after: `${final.length} windows restored`,
          can: true,
          why: `Undo returns the previous window layout. ${LAYOUT_UNDO_NOTE}`,
          data: { kind: 'layout', space, wins: prev },
        })
        const run = () => {
          const r = undoEntry(entry)
          if (r.ok) get().say('Layout undone', 'The previous window layout is back.', 'mint')
          else get().say('Not undone', r.error, 'neutral')
        }
        get().say(
          gap ? `Restored with ${gap} missing: ${snap.name}` : `Workspace restored: ${snap.name}`,
          gap ? `Not available: ${missing.join(', ')}.` : `All ${final.length} windows are back.`,
          gap ? 'amb' : 'mint',
          { label: 'Undo', run },
        )
      },
      saveSnapshot(space) {
        const w = copy(wins(space))
        const n = get().snaps[space].length
        const name = `Saved 14:${20 + n}`
        set((s) => ({ snaps: { ...s.snaps, [space]: [...s.snaps[space], { name, when: 'Today, just now', missing: [], wins: w }] } }))
        useHistory.getState().record({
          cat: 'Workspace',
          title: `Saved snapshot of ${SPACES[space].name}`,
          detail: `${w.length} windows`,
          before: `${n} snapshots`,
          after: `${n + 1} snapshots`,
          can: false,
          why: 'A saved snapshot changes no windows or files.',
        })
        get().say('Snapshot saved', `“${name}” can be restored from Spaces. Simulated: kept for this session only.`, 'mint')
      },
    }
  })
}

// The app store runs on a scheduler that tests may swap for a manual one (non-production hook in page.tsx).
let active: Scheduler = browserScheduler
export const appScheduler: Scheduler = { after: (ms, fn) => active.after(ms, fn), cancel: (id) => active.cancel(id), step: (ms) => active.step(ms) }
export const swapScheduler = (s: Scheduler) => { active = s }

export const useShell = createShellStore(appScheduler, initialShell())
