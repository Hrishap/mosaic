// The little desktop drawn for a mode: coloured boxes, never real windows. Ported from design/source/Desktop.dc.html (modePv, modeSil, modeKind).
import { ROLES } from './fixtures'
import { layoutOf, type Mode } from './engine'
import type { Layout, LayoutWin } from './fixtures'

export type Tone = 'dim' | 'faint' | 'mint' | 'amb' | 'black' | 'paper' | 'ink' | 'grey' | 'red' | 'green' | 'blue' | 'sand' | 'frame' | 'page' | 'dark'
export type Bar = { x: number; y: number; w: number; h: number; c: Tone }
export type PvWin = { name: string; x: number; y: number; w: number; h: number; z: number; ok: boolean; app: string; top: boolean; bars: Bar[] }
export type Pv = { wins: PvWin[]; tray: string[]; flags: string; label: string; empty: boolean }
type Frame = LayoutWin & { min?: boolean }

const KIND: Record<string, string> = { code: 'code', 'x-vscode': 'code', term: 'term', web: 'web', 'x-firefox': 'web', pdf: 'pdf', notes: 'notes', 'x-obsidian': 'notes', git: 'git', logs: 'logs', files: 'files', 'x-gimp': 'canvas', 'x-krita': 'canvas', 'x-blender': 'canvas', 'x-audacity': 'wave', 'x-libreoffice': 'doc', 'x-thunderbird': 'cal' }
const ROLE_KIND: Record<string, string> = { editor: 'code', terminal: 'term', browser: 'web', reader: 'pdf', writer: 'doc', image: 'canvas', audio: 'wave', calendar: 'cal', files: 'files', notes: 'notes', meeting: 'web', docs: 'pdf', git: 'git', logs: 'logs' }
export const kindOf = (app: string, role: string): string => (role === 'video' ? 'video' : role === 'slides' ? 'slides' : KIND[app] ?? ROLE_KIND[role] ?? 'doc')

/** Boxes in percent of the window body. */
export function silhouette(kind: string): Bar[] {
  const out: Bar[] = []
  const R = (x: number, y: number, w: number, h: number, c: Tone) => out.push({ x, y, w, h, c })
  if (kind === 'code') { R(0, 0, 18, 100, 'faint'); [[24, 40], [28, 52], [32, 30], [32, 46], [28, 22], [24, 36], [28, 55], [32, 28], [24, 14]].forEach(([x, w], i) => R(x, 7 + i * 10, w, 3.5, i % 4 === 1 ? 'mint' : i % 5 === 2 ? 'amb' : 'dim')) }
  else if (kind === 'term') { R(0, 0, 100, 100, 'black'); [52, 34, 66, 24, 58, 12].forEach((w, i) => { R(6, 10 + i * 14, 3, 5, 'mint'); R(12, 10 + i * 14, w, 5, 'dim') }) }
  else if (kind === 'web') { R(0, 0, 100, 11, 'faint'); R(6, 3, 62, 5, 'dim'); R(6, 18, 54, 8, 'dim'); R(6, 32, 40, 4, 'faint'); R(6, 40, 46, 4, 'faint'); R(60, 18, 34, 40, 'blue'); R(6, 64, 27, 28, 'faint'); R(37, 64, 27, 28, 'faint'); R(68, 64, 26, 28, 'faint') }
  else if (kind === 'pdf') { R(0, 0, 100, 100, 'dark'); R(14, 5, 72, 95, 'paper'); R(22, 13, 44, 4, 'ink'); [24, 31, 38, 45, 52, 66, 73, 80, 87].forEach((y, i) => R(22, y, i % 3 === 2 ? 40 : 56, 2.2, 'grey')) }
  else if (kind === 'doc') { R(0, 0, 100, 9, 'faint'); R(18, 16, 64, 84, 'page'); R(26, 24, 34, 5, 'ink'); [38, 46, 54, 62, 70, 78].forEach((y, i) => R(26, y, i % 2 ? 38 : 48, 2.5, 'grey')) }
  else if (kind === 'notes') { R(0, 0, 28, 100, 'faint'); R(36, 9, 40, 6, 'paper'); [24, 33, 42, 56, 65, 74].forEach((y, i) => { R(36, y, 3, 3, i < 3 ? 'amb' : 'dim'); R(43, y, i % 2 ? 34 : 46, 3, 'dim') }) }
  else if (kind === 'git') [10, 22, 34, 46, 58, 70, 82].forEach((y, i) => R(6, y, i % 3 ? 70 : 84, 8, i === 2 || i === 3 ? 'red' : i === 4 || i === 5 ? 'green' : 'faint'))
  else if (kind === 'logs') { R(0, 0, 100, 100, 'black'); [8, 22, 36, 50, 64, 78].forEach((y, i) => { R(4, y, 10, 6, i === 3 ? 'amb' : 'faint'); R(18, y, [60, 44, 70, 76, 38, 52][i], 6, i === 3 ? 'amb' : 'dim') }) }
  else if (kind === 'files') { R(0, 0, 22, 100, 'faint');[0, 1, 2, 3, 4, 5].forEach((i) => R(28 + (i % 3) * 24, 12 + Math.floor(i / 3) * 40, 19, 28, i === 1 ? 'sand' : 'dim')) }
  else if (kind === 'canvas') { R(0, 0, 8, 100, 'faint'); R(78, 0, 22, 100, 'faint'); R(15, 12, 56, 76, 'page'); R(21, 22, 26, 40, 'mint'); R(38, 44, 26, 34, 'amb'); [8, 20, 32].forEach((y) => R(81, y, 16, 7, 'dim')) }
  else if (kind === 'video') { R(18, 6, 64, 48, 'black'); R(40, 20, 20, 20, 'faint'); [62, 74, 86].forEach((y, j) => { R(3, y, 6, 9, 'dim'); [[12, 24], [38, 18], [58, 36]].forEach(([x, w], i) => R(x + j * 2, y, w - j * 3, 9, (i + j) % 2 ? 'mint' : 'amb')) }); R(46, 58, 0.6, 40, 'paper') }
  else if (kind === 'wave') { [8, 34, 60].forEach((y, j) => { R(2, y, 12, 22, 'faint'); for (let i = 0; i < 22; i++) { const h = 4 + ((i * 7 + j * 5) % 9) * 2; R(17 + i * 3.7, y + 11 - h / 2, 2.2, h, j === 1 ? 'amb' : 'mint') } });[0, 1, 2, 3, 4].forEach((i) => R(20 + i * 14, 86, 5, 10, 'dim')) }
  else if (kind === 'cal') { for (let i = 0; i < 20; i++) R(4 + (i % 5) * 19, 16 + Math.floor(i / 5) * 20, 17, 17, i === 7 ? 'mint' : 'faint'); R(4, 5, 30, 5, 'dim') }
  else if (kind === 'slides') { R(0, 0, 14, 100, 'faint');[8, 30, 52].forEach((y, i) => R(2, y, 10, 17, i ? 'dim' : 'mint')); R(22, 14, 70, 72, 'paper'); R(30, 28, 40, 9, 'black'); R(30, 46, 28, 4, 'grey'); R(60, 52, 24, 24, 'mint') }
  return out
}

type Opts = { has: (app: string) => boolean; name: (app: string) => string; layout?: string | null; wins?: { app: string; x: number; y: number; w: number; h: number; z: number; min: boolean }[] }
/** `wins` draws windows already on the desktop; otherwise the mode's layout is drawn, slot by slot. */
export function previewOf(mode: Mode, o: Opts): Pv {
  const out: PvWin[] = [], placed = new Set<string>()
  const L: Layout | null = o.wins ? null : layoutOf(mode, o.layout || mode.layout)
  const win = (app: string, role: string, f: { x: number; y: number; w: number; h: number }, z: number, ok: boolean, top: boolean) => {
    const low = (ROLES[role]?.name ?? role).toLowerCase()
    const name = ok ? o.name(app) : app ? `${o.name(app)} · not installed` : `No ${low} chosen`
    out.push({ name, x: f.x / 13.72, y: f.y / 9, w: f.w / 13.72, h: f.h / 9, z, ok, app, top, bars: ok ? silhouette(kindOf(app, role)) : [] })
  }
  if (o.wins) { const v = o.wins.filter((w) => !w.min && w.app !== 'modes').sort((a, b) => a.z - b.z); v.forEach((w, i) => win(w.app, '', w, i + 1, o.has(w.app), i === v.length - 1)) }
  else if (L?.wins) L.wins.forEach((w: Frame, i, all) => { placed.add(w.app); win(w.app, '', w, i + 1, o.has(w.app), i === all.length - 1) })
  else if (L) L.slots.forEach(([role, x, y, w, h, z]) => { const app = mode.roles[role]; if (app && placed.has(app)) return; placed.add(app); win(app, role, { x, y, w, h }, z, o.has(app), z === 3) })
  const tray = o.wins ? o.wins.filter((w) => w.min).map((w) => w.app) : [...new Set(Object.keys(mode.roles).filter((r) => mode.open[r] && mode.roles[r] && o.has(mode.roles[r])).map((r) => mode.roles[r]))].filter((a) => !placed.has(a))
  const flags = [mode.focus === 'on' ? 'Do Not Disturb' : '', mode.previews === 'hide' ? 'Previews hidden' : '', mode.sound === 'silent' ? 'Silent' : ''].filter(Boolean).join(' · ')
  return { wins: out, tray: tray.slice(0, 8), flags, empty: !out.length, label: `${mode.name || 'New mode'} desktop preview: ${out.length ? out.map((w) => w.name).join(', ') : 'no layout chosen'}` }
}
