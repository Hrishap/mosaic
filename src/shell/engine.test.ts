import { describe, expect, it } from 'vitest'
import {
  activeApp, applyPreset, focusApp, linkFront, moveTo, openApp,
  pointerDelta, resizeTo, snapGhost, toggleMax, topZ,
} from './engine'
import type { AppId, Win } from './types'

const W = (app: AppId, z: number, min = false): Win => ({
  uid: z, app, x: 0, y: 0, w: 500, h: 400, z, min, max: false, group: null,
})
const frame = (w: Win | undefined) => [w?.x, w?.y, w?.w, w?.h]
const by = (wins: Win[], app: AppId) => wins.find((w) => w.app === app)

describe('openApp', () => {
  it('places code at the centred source frame with z 1', () => {
    const w = openApp([], 'code')[0]
    expect(frame(w)).toEqual([280, 138, 756, 604])
    expect(w.z).toBe(1)
  })
  it('only raises an app already present', () => {
    const wins = [W('code', 1, true), W('web', 2)]
    const out = openApp(wins, 'code')
    expect(out).toHaveLength(2)
    expect(by(out, 'code')).toMatchObject({ z: 3, min: false })
  })
  it('offsets x by (n % 3) * 28 - 28', () => {
    const out = openApp([W('code', 1), W('web', 2)], 'term')
    expect(by(out, 'term')?.x).toBe(Math.round((1372 - 520) / 2) + 28)
    const third = openApp([W('code', 1), W('web', 2), W('term', 3)], 'notes')
    expect(by(third, 'notes')?.x).toBe(Math.round((1372 - 560) / 2) - 28)
  })
})

describe('active / focus', () => {
  it('activeApp ignores minimized windows and handles empty', () => {
    expect(activeApp([W('code', 5, true), W('web', 2)])).toBe('web')
    expect(activeApp([])).toBeNull()
  })
  it('focusApp on the active app returns the same array', () => {
    const wins = [W('code', 1), W('web', 2)]
    expect(focusApp(wins, 'web')).toBe(wins)
    expect(by(focusApp(wins, 'code'), 'code')?.z).toBe(topZ(wins))
  })
})

describe('applyPreset', () => {
  it('workspace places the session windows, minimises the rest and closes nothing', () => {
    const out = applyPreset('workspace', [W('notes', 1), W('hub', 2)])
    expect(frame(by(out, 'agent'))).toEqual([248, 16, 660, 596])
    expect(by(out, 'notes')?.min).toBe(true)
    expect(out.map((w) => w.app).sort()).toEqual(['agent', 'code', 'git', 'hub', 'notes', 'project', 'session', 'web'])
  })
  const base = [W('code', 1), W('web', 2), W('term', 3), W('files', 4)]
  it('build', () => {
    const top = topZ(base)
    const out = applyPreset('build', base)
    expect(frame(by(out, 'code'))).toEqual([16, 16, 808, 868])
    expect(frame(by(out, 'web'))).toEqual([840, 16, 516, 488])
    expect(frame(by(out, 'term'))).toEqual([840, 520, 516, 364])
    expect([by(out, 'code')?.z, by(out, 'web')?.z, by(out, 'term')?.z]).toEqual([top + 3, top + 1, top + 2])
    expect(by(out, 'files')?.min).toBe(true)
  })
  it('adds missing preset apps', () => {
    const out = applyPreset('review', [W('code', 1)])
    expect(frame(by(out, 'web'))).toEqual([16, 16, 872, 868])
    expect(frame(by(out, 'code'))).toEqual([904, 16, 452, 560])
    expect(frame(by(out, 'notes'))).toEqual([904, 592, 452, 292])
    expect(out.every((w) => !w.min)).toBe(true)
  })
  it('roomdesk places exactly the four windows, minimises the rest and creates the missing', () => {
    const top = topZ(base)
    const out = applyPreset('roomdesk', base)
    expect(frame(by(out, 'room'))).toEqual([16, 16, 780, 548])
    expect(frame(by(out, 'roomrev'))).toEqual([808, 16, 548, 600])
    expect(frame(by(out, 'code'))).toEqual([16, 576, 780, 308])
    expect(frame(by(out, 'term'))).toEqual([808, 628, 548, 256])
    expect([by(out, 'room')?.z, by(out, 'roomrev')?.z, by(out, 'code')?.z, by(out, 'term')?.z]).toEqual([top + 4, top + 3, top + 2, top + 1])
    expect(out.filter((w) => !w.min).map((w) => w.app).sort()).toEqual(['code', 'room', 'roomrev', 'term'])
    expect(by(out, 'web')?.min && by(out, 'files')?.min).toBe(true)
  })
  it('focus places the active app, defaulting to code', () => {
    expect(frame(by(applyPreset('focus', [W('code', 1), W('web', 2)]), 'web'))).toEqual([190, 24, 992, 852])
    expect(frame(by(applyPreset('focus', []), 'code'))).toEqual([190, 24, 992, 852])
  })
})

describe('moveTo / resizeTo', () => {
  const o = { x: 100, y: 100, w: 700, h: 500 }
  it('clamps movement', () => {
    expect(moveTo(o, 5000, 5000)).toEqual({ x: 1252, y: 860 })
    expect(moveTo(o, -9999, -9999)).toEqual({ x: 120 - 434, y: 0 }) // tab = 0.62 * 700
    expect(moveTo({ ...o, w: 340 }, -9999, 0).x).toBe(120 - 300) // tab minimum
  })
  it('shrinking a window parked off the left keeps 120 px of its tab on stage', () => {
    const off = { x: -500, y: 0, w: 1000, h: 500 } // tab 620
    expect(resizeTo(off, 'e', -600, 0)).toEqual({ x: 120 - 300, w: 400, h: 500 })
  })
  it('resize has minimums and per-mode axes', () => {
    expect(resizeTo(o, 'se', -9999, -9999)).toEqual({ x: 100, w: 340, h: 220 })
    expect(resizeTo(o, 'e', 50, 50)).toEqual({ x: 100, w: 750, h: 500 })
    expect(resizeTo(o, 's', 50, 50)).toEqual({ x: 100, w: 700, h: 550 })
  })
})

describe('snapGhost', () => {
  it('snaps to edges', () => {
    expect(snapGhost(10, 400)).toEqual({ x: 16, y: 16, w: 808, h: 868 })
    expect(snapGhost(1360, 400)).toEqual({ x: 840, y: 16, w: 516, h: 868 })
    expect(snapGhost(600, 4)).toEqual({ x: 16, y: 16, w: 1340, h: 868 })
    expect(snapGhost(600, 400)).toBeNull()
  })
})

describe('toggleMax / linkFront / pointerDelta', () => {
  it('toggleMax twice restores; absent app is unchanged', () => {
    const wins = [W('code', 1)]
    const once = toggleMax(wins, 'code')
    expect(once[0].max).toBe(true)
    expect(frame(toggleMax(once, 'code')[0])).toEqual(frame(wins[0]))
    expect(toggleMax(once, 'code')[0].max).toBe(false)
    expect(toggleMax(wins, 'web')).toEqual(wins)
  })
  it('linkFront links the two top windows, then unlinks', () => {
    const wins = [W('code', 1), W('web', 2), W('term', 3), W('files', 9, true)]
    const linked = linkFront(wins)
    const g = by(linked, 'term')?.group
    expect(g).toBeTruthy()
    expect(by(linked, 'web')?.group).toBe(g)
    expect(by(linked, 'code')?.group).toBeNull()
    expect(by(linked, 'files')?.group).toBeNull()
    expect(linkFront(linked).every((w) => w.group === null)).toBe(true)
  })
  it('linkFront with fewer than two windows is a no-op', () => {
    const wins = [W('code', 1)]
    expect(linkFront(wins)).toBe(wins)
  })
  it('pointerDelta divides by scale', () => {
    expect(pointerDelta(300, 200, 0.5)).toBe(200)
    expect(pointerDelta(300, 200, 1)).toBe(100)
  })
})
