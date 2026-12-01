import { create } from 'zustand'
import { browserScheduler, type Scheduler } from '../sim/scheduler'
import { focusApp, moveTo, openApp, pointerDelta, resizeTo, snapGhost, toggleMax, topZ } from '../shell/engine'
import { initialShell, type DragState, type MenuState, type ShellState } from '../shell/scenes'
import type { SpaceId } from '../shell/fixtures'
import type { AppId, Win } from '../shell/types'

type Pointer = { x: number; y: number }
type Actions = {
  open(app: AppId): void
  focus(app: AppId): void
  minimize(app: AppId): void
  close(app: AppId): void
  toggleMax(app: AppId): void
  nudge(app: AppId, dx: number, dy: number): void
  nudgeSize(app: AppId, dw: number, dh: number): void
  setSpace(id: SpaceId): void
  startDrag(app: AppId, mode: DragState['mode'], p: Pointer & { rl: number; rt: number }, scale: number): void
  moveDrag(p: Pointer): void
  endDrag(): void
  cancelDrag(): void
  setPanel(panel: ShellState['panel']): void
  openMenu(target: Omit<MenuState, 'id'>): void
  closeMenu(): void
  closeToast(): void
  say(title: string, body: string, tone: string): void
  applyScene(state: ShellState): void
}

const TOAST_MS = 7000

export function createShellStore(scheduler: Scheduler, initial: ShellState) {
  let toastTimer = 0
  return create<ShellState & Actions>()((set, get) => {
    const wins = () => get().sets[get().current]
    const setWins = (w: Win[], extra: Partial<ShellState> = {}) =>
      set((s) => ({ sets: { ...s.sets, [s.current]: w }, ...extra }))
    const clearDrag = { drag: null, ghost: null }
    return {
      ...initial,
      open: (app) => setWins(openApp(wins(), app)),
      focus: (app) => setWins(focusApp(wins(), app)),
      minimize: (app) => setWins(wins().map((w) => (w.app === app ? { ...w, min: true } : w))),
      close(app) {
        if (get().drag?.ids.includes(app)) get().cancelDrag()
        setWins(wins().filter((w) => w.app !== app))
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
      setSpace: (id) => set({ current: id, ...clearDrag, menu: null }),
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
          drag: { app, mode, ids, orig, sx: p.x, sy: p.y, scale, rl: p.rl, rt: p.rt },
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
        const ghost =
          d.mode === 'move' && d.ids.length === 1 ? snapGhost((p.x - d.rl) / d.scale - 68, (p.y - d.rt) / d.scale) : null
        setWins(next, { ghost })
      },
      endDrag() {
        const { drag, ghost } = get()
        if (!drag) return
        setWins(wins().map((w) => (ghost && w.app === drag.app ? { ...w, ...ghost } : w)), clearDrag)
      },
      cancelDrag() {
        const d = get().drag
        if (!d) return
        setWins(wins().map((w) => (d.orig[w.app] ? { ...w, ...d.orig[w.app] } : w)), clearDrag)
      },
      setPanel: (panel) => set({ panel }),
      openMenu: (t) => set((s) => ({ menu: { ...t, id: (s.menu?.id ?? 0) + 1 }, toast: null })),
      closeMenu: () => set({ menu: null }),
      closeToast: () => set({ toast: null }),
      say(title, body, tone) {
        const toast = { title, body, tone }
        scheduler.cancel(toastTimer)
        set({ toast })
        toastTimer = scheduler.after(TOAST_MS, () => {
          if (get().toast === toast) set({ toast: null })
        })
      },
      applyScene: (state) => set({ ...state }),
    }
  })
}

// The app store runs on a scheduler that tests may swap for a manual one (non-production hook in page.tsx).
let active: Scheduler = browserScheduler
const swappable: Scheduler = { after: (ms, fn) => active.after(ms, fn), cancel: (id) => active.cancel(id), step: (ms) => active.step(ms) }
export const swapScheduler = (s: Scheduler) => { active = s }

export const useShell = createShellStore(swappable, initialShell())
