import { nextUid } from './engine'
import type { AppId, Win } from './types'

export type SpaceId = 'dev' | 'study' | 'reel'
export type SpaceColor = '--mint' | '--amb' | '--coral'
export type Snapshot = { name: string; when: string; missing: string[]; wins: Win[] }

// Source: Desktop.dc.html workspace info line (~2873). Colours are token names, never hex.
export const SPACES: Record<SpaceId, { num: string; name: string; sub: string; color: SpaceColor; hint: string }> = {
  dev: { num: '01', name: 'DevPulse', sub: 'Development · saved 14:12 · 2 tests failing', color: '--mint', hint: '2 tests are failing in DevPulse' },
  study: { num: '02', name: 'Thesis', sub: 'Study · saved Wed 21:10 · 3 documents', color: '--amb', hint: 'Summarize the open paper' },
  reel: { num: '03', name: 'Demo reel', sub: 'Creator · saved Sun 17:40 · asset drive missing', color: '--coral', hint: 'Asset drive is not connected' },
}

// DevPulse's subtitle and hint follow the simulated test fix.
export function spaceCopy(id: SpaceId, fixed: boolean, ran: boolean): { sub: string; hint: string } {
  const { sub, hint } = SPACES[id]
  if (id !== 'dev' || !fixed) return { sub, hint }
  return {
    sub: sub.replace('2 tests failing', ran ? '48 tests passed' : 'test edited, not yet run'),
    hint: `pulse.test.ts fixed · ${ran ? '48 tests passed' : 'run the tests to confirm'}`,
  }
}

export const SPACE_IDS = Object.keys(SPACES) as SpaceId[]

const W = (app: AppId, x: number, y: number, w: number, h: number, z: number, min = false): Win => ({
  uid: nextUid(), app, x, y, w, h, z, min, max: false, group: null,
})

// Source: Desktop.dc.html snapshots() (286-298). All windows use the six AppIds that exist; none dropped.
// A function so every caller gets fresh objects, never a shared mutable singleton.
export function snapshots(): Record<SpaceId, Snapshot[]> {
  return {
    dev: [
      { name: 'Current', when: 'Today 14:12', missing: ['Dev server process', 'USB drive “ASSETS”'], wins: [W('web', 566, 36, 760, 520, 1), W('term', 818, 520, 524, 354, 2), W('code', 36, 112, 756, 604, 3), W('notes', 180, 130, 560, 520, 0, true)] },
      { name: 'Before refactor', when: 'Thu 19 Nov 18:40', missing: ['Branch preview server'], wins: [W('notes', 868, 36, 468, 480, 1), W('term', 560, 500, 640, 372, 2), W('code', 24, 36, 820, 680, 3)] },
      { name: 'Friday standup', when: 'Fri 20 Nov 09:55', missing: [], wins: [W('notes', 40, 60, 480, 560, 2), W('web', 400, 130, 920, 640, 3)] },
    ],
    study: [{ name: 'Current', when: 'Wed 25 Nov 21:10', missing: [], wins: [W('web', 700, 380, 620, 480, 1), W('pdf', 36, 28, 640, 690, 2), W('notes', 720, 48, 560, 440, 3)] }],
    reel: [{ name: 'Current', when: 'Sun 22 Nov 17:40', missing: ['USB drive “ASSETS”', 'Video editor project cache'], wins: [W('notes', 760, 80, 500, 520, 1), W('files', 40, 60, 780, 520, 2)] }],
  }
}

export const initialSets = (): Record<SpaceId, Win[]> => {
  const s = snapshots()
  return { dev: s.dev[0].wins, study: s.study[0].wins, reel: s.reel[0].wins }
}
