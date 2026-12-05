import { beforeEach, describe, expect, it } from 'vitest'
import { LAYOUT_UNDO_NOTE, type NewEntry } from '../features/history/engine'
import { useHistory } from '../features/history/store'
import { activeApp } from '../shell/engine'
import { sceneFromSearch, initialShell } from '../shell/scenes'
import type { Win } from '../shell/types'
import { createManualScheduler } from '../sim/scheduler'
import { useProject } from './project'
import { createShellStore, swapScheduler, useShell } from './shell'
import { undoEntry } from './undo'

const base: NewEntry = { cat: 'Workspace', title: 't', detail: 'd', before: 'b', after: 'a', can: true, why: 'why' }
const saved = (): Win[] => [{ uid: 0, app: 'pdf', x: 10, y: 20, w: 500, h: 400, z: 1, min: false, max: false, group: null }]
// uids differ between two builds of the same layout
const bare = (wins: Win[]) => wins.map((w) => ({ ...w, uid: 0 }))
const entry = (id: string) => useHistory.getState().entries.find((e) => e.id === id)!
const initialHistory = useHistory.getState()

beforeEach(() => {
  useHistory.setState(initialHistory, true)
  useShell.getState().applyScene(initialShell())
})

describe('useHistory', () => {
  it('is seeded with five entries and records from AH-0425', () => {
    expect(useHistory.getState().entries.map((e) => e.id)).toEqual(['AH-0424', 'AH-0423', 'AH-0421', 'AH-0417', 'AH-0412'])
    expect(useHistory.getState().record(base)).toBe('AH-0425')
    expect(useHistory.getState().entries[0].id).toBe('AH-0425')
  })
})

describe('undoEntry', () => {
  it('restores the windows of the recorded space, once', () => {
    const wins = saved()
    const id = useHistory.getState().record({ ...base, data: { kind: 'layout', space: 'study', wins } })
    const dev = useShell.getState().sets.dev
    expect(undoEntry(id)).toEqual({ ok: true })
    expect(bare(useShell.getState().sets.study)).toEqual(wins)
    expect(useShell.getState().sets.study[0]).not.toBe(wins[0])
    expect(useShell.getState().sets.dev).toBe(dev)
    expect(entry(id).undone).toBe(true)
    useShell.getState().close('pdf', 'study')
    expect(undoEntry(id).ok).toBe(false)
    expect(useShell.getState().sets.study).toEqual([])
  })
  it('keeps the History window open when the earlier layout did not have it', () => {
    const id = useHistory.getState().record({ ...base, data: { kind: 'layout', space: 'dev', wins: saved() } })
    useShell.getState().open('ledger')
    expect(undoEntry(id).ok).toBe(true)
    expect(useShell.getState().sets.dev.map((w) => w.app)).toEqual(['pdf', 'ledger'])
  })
  it('puts the kept History window above the restored windows', () => {
    const id = useHistory.getState().record({ ...base, data: { kind: 'layout', space: 'dev', wins: [{ ...saved()[0], z: 99 }] } })
    useShell.getState().open('ledger')
    undoEntry(id)
    expect(activeApp(useShell.getState().sets.dev)).toBe('ledger')
  })
  it('a restore entry says beforehand which windows its undo closes', () => {
    swapScheduler(createManualScheduler())
    useShell.getState().restore('dev', 0)
    expect(useHistory.getState().entries[0].why).toBe(`Undo returns the previous window layout. ${LAYOUT_UNDO_NOTE}`)
    expect(LAYOUT_UNDO_NOTE).toBe('Windows opened or moved into this workspace since are closed. Files are not touched.')
  })
  it('only marks a sample entry without data', () => {
    const sets = useShell.getState().sets
    expect(undoEntry('AH-0424')).toEqual({ ok: true })
    expect(entry('AH-0424').undone).toBe(true)
    expect(useShell.getState().sets).toBe(sets)
  })
  it('undoes the test fix, once', () => {
    useProject.getState().setFixed(true)
    const id = useHistory.getState().record({ ...base, cat: 'AI', data: { kind: 'fix' } })
    expect(undoEntry(id)).toEqual({ ok: true })
    expect(useProject.getState().fixed).toBe(false)
    expect(entry(id).undone).toBe(true)
    useProject.getState().setFixed(true)
    expect(undoEntry(id).ok).toBe(false)
    expect(useProject.getState().fixed).toBe(true)
  })
  it('refuses unknown and final entries with a reason', () => {
    expect(undoEntry('AH-9999').ok).toBe(false)
    expect(undoEntry('AH-0423')).toEqual({ ok: false, error: entry('AH-0423').why })
    expect(entry('AH-0423').undone).toBe(false)
  })
})

describe('setLayout', () => {
  it('lands a pending restore first and clears the arrange undo', () => {
    const clock = createManualScheduler()
    const s = createShellStore(clock, initialShell())
    s.getState().restore('dev', 1) // staggered: still placing
    s.getState().setLayout('dev', saved())
    clock.step(10000) // no restore timer is left to overwrite it
    expect(bare(s.getState().sets.dev)).toEqual(saved())
    expect(s.getState().undo).toBeNull()
  })
})

describe('history scene', () => {
  it('opens the History window on top of the dev workspace', () => {
    const { id, state } = sceneFromSearch('?scene=history')
    expect(id).toBe('history')
    const w = state.sets.dev.find((q) => q.app === 'ledger')!
    expect(w).toMatchObject({ x: 150, y: 74, w: 1100, h: 740, min: false })
    expect(w.z).toBe(Math.max(...state.sets.dev.map((q) => q.z)))
  })
})
