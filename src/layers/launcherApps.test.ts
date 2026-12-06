import { describe, expect, it } from 'vitest'
import { createManualScheduler } from '../sim/scheduler'
import { initialShell, sceneFromSearch } from '../shell/scenes'
import { createShellStore } from '../store/shell'
import { launcherApps } from './launcherApps'

describe('launcherApps', () => {
  const wins = initialShell().sets.dev
  it('lists apps of this workspace first, front to back, then the rest', () => {
    expect(launcherApps(wins, '').slice(0, 4).map((a) => a.state)).toEqual(Array(4).fill('Running here'))
    const front = [...wins].sort((a, b) => b.z - a.z).map((w) => w.app)
    expect(launcherApps(wins, '').map((a) => a.app)).toEqual([...front, 'files', 'pdf', 'ledger', 'settings'])
    expect(launcherApps(wins, '').slice(4).map((a) => a.state)).toEqual(['Open', 'Open', 'Open', 'Open'])
  })
  it('matches a trimmed, case-insensitive substring of the name', () => {
    expect(launcherApps(wins, ' TERM ').map((a) => a.app)).toEqual(['term'])
    expect(launcherApps(wins, 'zzz')).toEqual([])
  })
})

describe('layer state', () => {
  const make = () => createShellStore(createManualScheduler(), initialShell())
  it('scene=launcher opens the launcher', () => {
    expect(sceneFromSearch('?scene=launcher').state.layer).toBe('launcher')
    expect(initialShell().layer).toBeNull()
  })
  it('setLayer clears the menu and panel and cancels a drag', () => {
    const s = make()
    const before = s.getState().sets.dev.find((w) => w.app === 'code')!.x
    s.getState().openMenu({ kind: 'desk', x: 0, y: 0 })
    s.getState().startDrag('code', 'move', { x: 0, y: 0, rl: 0, rt: 0 }, 1)
    s.getState().moveDrag({ x: 40, y: 0 })
    s.setState({ panel: 'arrange' })
    s.getState().setLayer('launcher')
    expect(s.getState()).toMatchObject({ layer: 'launcher', menu: null, panel: null, drag: null, ghost: null })
    expect(s.getState().sets.dev.find((w) => w.app === 'code')!.x).toBe(before)
  })
  it.each([
    ['setSpace', (s: ReturnType<typeof make>) => s.getState().setSpace('study')],
    ['open', (s: ReturnType<typeof make>) => s.getState().open('files')],
    ['setPanel', (s: ReturnType<typeof make>) => s.getState().setPanel('arrange')],
    ['applyScene', (s: ReturnType<typeof make>) => s.getState().applyScene(initialShell())],
  ])('%s closes the layer', (_n, act) => {
    const s = make()
    s.getState().setLayer('launcher')
    act(s)
    expect(s.getState().layer).toBeNull()
  })
})
