import { APPS } from './apps'
import type { SpaceId } from './fixtures'
import type { AppId, Rect, Win } from './types'

// Source: Desktop.dc.html window render (~line 2895): g = w.max ? {x:0,y:0,w:1372,h:900} : w. Stage is 1372x900.
export const MAX_FRAME: Rect = { x: 0, y: 0, w: 1372, h: 900 }

let uid = 0
export const nextUid = (): number => ++uid

const mk = (app: AppId, x: number, y: number, w: number, h: number, z: number): Win => ({
  uid: nextUid(), app, x, y, w, h, z, min: false, max: false, group: null,
})

export const topZ = (wins: Win[]): number => wins.reduce((m, w) => Math.max(m, w.z), 0) + 1

export function activeApp(wins: Win[]): AppId | null {
  let best: Win | null = null
  for (const w of wins) if (!w.min && (!best || w.z > best.z)) best = w
  return best ? best.app : null
}

const raise = (wins: Win[], app: AppId): Win[] => {
  const z = topZ(wins)
  return wins.map((w) => (w.app === app ? { ...w, z, min: false } : w))
}

export function focusApp(wins: Win[], app: AppId): Win[] {
  return activeApp(wins) === app ? wins : raise(wins, app)
}

export function openApp(wins: Win[], app: AppId): Win[] {
  if (wins.some((w) => w.app === app)) return raise(wins, app)
  const a = APPS[app]
  const w = Math.min(a.w, 1340)
  const h = Math.min(a.h, 860)
  const x = Math.max(16, Math.round((1372 - w) / 2) + (wins.length % 3) * 28 - 28)
  const y = Math.max(16, Math.round((900 - h) / 2) - 10)
  return [...wins, mk(app, x, y, w, h, topZ(wins))]
}

type Place = Partial<Record<AppId, readonly [number, number, number, number, number]>>

export function applyPreset(kind: 'build' | 'review' | 'focus' | 'workspace' | 'roomdesk', wins: Win[]): Win[] {
  const top = topZ(wins)
  const place = ({
    build: { code: [16, 16, 808, 868, 3], web: [840, 16, 516, 488, 1], term: [840, 520, 516, 364, 2] },
    review: { web: [16, 16, 872, 868, 3], code: [904, 16, 452, 560, 2], notes: [904, 592, 452, 292, 1] },
    focus: { [activeApp(wins) ?? 'code']: [190, 24, 992, 852, 3] },
    workspace: { project: [16, 16, 220, 868, 2], agent: [248, 16, 660, 596, 7], git: [248, 624, 660, 260, 3], session: [920, 16, 436, 392, 4], code: [920, 420, 436, 252, 5], web: [920, 684, 436, 200, 1] },
    roomdesk: { room: [16, 16, 780, 548, 4], roomrev: [808, 16, 548, 600, 3], code: [16, 576, 780, 308, 2], term: [808, 628, 548, 256, 1] },
  } satisfies Record<string, Place>)[kind] as Place
  let out = wins
  for (const app of Object.keys(place) as AppId[]) {
    if (!out.some((w) => w.app === app)) out = [...out, mk(app, 0, 0, 500, 400, 0)]
  }
  return out.map((w) => {
    const p = place[w.app]
    return p
      ? { ...w, x: p[0], y: p[1], w: p[2], h: p[3], z: top + p[4], min: false, max: false }
      : { ...w, min: true }
  })
}

export const pointerDelta = (client: number, start: number, scale: number): number =>
  (client - start) / scale

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export const tabWidth = (w: number): number => Math.min(Math.max(300, Math.round(w * 0.62)), w)

const KEEP = 120 // px of the title tab that always stays on stage, so a mouse can bring a window back
const minX = (w: number) => KEEP - tabWidth(w) // the tab starts at the window's left edge

export const moveTo = (o: Rect, dx: number, dy: number): { x: number; y: number } => ({
  x: Math.round(clamp(o.x + dx, minX(o.w), MAX_FRAME.w - KEEP)),
  y: Math.round(clamp(o.y + dy, 0, 860)),
})

export const resizeTo = (
  o: Rect,
  mode: 'e' | 's' | 'se',
  dx: number,
  dy: number,
): { x: number; w: number; h: number } => {
  const w = mode === 's' ? o.w : Math.round(Math.max(340, o.w + dx))
  const h = mode === 'e' ? o.h : Math.round(Math.max(220, o.h + dy))
  return { x: Math.max(o.x, minX(w)), w, h } // a narrower window has a narrower tab
}

export function snapGhost(px: number, py: number): Rect | null {
  if (px < 18) return { x: 16, y: 16, w: 808, h: 868 }
  if (px > 1352) return { x: 840, y: 16, w: 516, h: 868 }
  if (py < 8) return { x: 16, y: 16, w: 1340, h: 868 }
  return null
}

export function toggleMax(wins: Win[], app: AppId): Win[] {
  const z = topZ(wins)
  return wins.map((w) => (w.app === app ? { ...w, max: !w.max, z } : w))
}

export function linkFront(wins: Win[]): Win[] {
  const [a, b] = wins.filter((w) => !w.min).sort((p, q) => q.z - p.z)
  if (a && a.group !== null) return unlink(wins, a.group)
  if (!a || !b) return wins
  const group = `${a.app}+${b.app}`
  return unlink(wins, b.group).map((w) => (w.app === a.app || w.app === b.app ? { ...w, group } : w))
}

const unlink = (wins: Win[], group: string | null): Win[] =>
  group === null ? wins : wins.map((w) => (w.group === group ? { ...w, group: null } : w))

// A group left with one window is dissolved.
export function closeApp(wins: Win[], app: AppId): Win[] {
  const group = wins.find((w) => w.app === app)?.group ?? null
  const rest = wins.filter((w) => w.app !== app)
  return rest.filter((w) => w.group === group).length < 2 ? unlink(rest, group) : rest
}

// Null when there is nothing to move or the target already has the app: a workspace keeps one window per app.
export function moveToSpace(sets: Record<SpaceId, Win[]>, app: AppId, from: SpaceId, to: SpaceId): Record<SpaceId, Win[]> | null {
  const me = sets[from].find((w) => w.app === app)
  if (!me || to === from || sets[to].some((w) => w.app === app)) return null
  const moved = { ...me, min: false, max: false, group: null, z: topZ(sets[to]) }
  return { ...sets, [from]: closeApp(sets[from], app), [to]: [...sets[to], moved] }
}

// A layout about to be applied to a space: an app already there keeps its window (uid). A uid that has since
// moved to another space is replaced, so two windows never share a React key; that app's local state resets.
export function adoptUids(layout: Win[], space: SpaceId, sets: Record<SpaceId, Win[]>): Win[] {
  const elsewhere = new Set(Object.entries(sets).flatMap(([id, wins]) => (id === space ? [] : wins.map((w) => w.uid))))
  return layout.map((w) => {
    const here = sets[space].find((x) => x.app === w.app)
    return { ...w, uid: here ? here.uid : elsewhere.has(w.uid) ? nextUid() : w.uid }
  })
}
