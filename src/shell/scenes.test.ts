import { describe, expect, it } from 'vitest'
import { createPreferencesStore } from '../store/preferences'
import { createShellStore } from '../store/shell'
import { createManualScheduler } from '../sim/scheduler'
import { effectiveTheme, initialShell, sceneFromSearch } from './scenes'
import { snapshots } from './fixtures'

describe('sceneFromSearch', () => {
  it.each(['?scene=nonsense', '', '?scene=', '?scene=work&scene=light', 'scene=arrange&scene=arrange', '?scene=Light'])(
    '%j falls back to work',
    (q) => expect(sceneFromSearch(q).id).toBe('work'),
  )
  it('non-string input falls back to work', () => {
    expect(sceneFromSearch(undefined as unknown as string).id).toBe('work')
  })
  it('arrange: build preset on dev with panel', () => {
    for (const q of ['?scene=arrange', 'scene=arrange']) {
      const { id, state } = sceneFromSearch(q)
      expect(id).toBe('arrange')
      expect(state.panel).toBe('arrange')
      expect(state.sets.dev.find((w) => w.app === 'code')).toMatchObject({ x: 16, y: 16, w: 808, h: 868 })
    }
  })
  it('light sets the override only; work has none', () => {
    expect(sceneFromSearch('?scene=light').state.themeOverride).toBe('light')
    expect(sceneFromSearch('').state.themeOverride).toBeNull()
    expect(effectiveTheme('dark', 'light')).toBe('light')
    expect(effectiveTheme('dark', null)).toBe('dark')
  })
  it('never touches preferences storage', () => {
    const calls: string[] = []
    createPreferencesStore({
      getItem: () => (calls.push('get'), null),
      setItem: () => void calls.push('set'),
    })
    calls.length = 0 // creation itself reads once; scenes must add nothing
    const shell = createShellStore(createManualScheduler(), initialShell())
    shell.getState().applyScene(sceneFromSearch('?scene=light').state)
    sceneFromSearch('?scene=arrange')
    expect(calls).toEqual([])
  })
  it('fixtures are fresh per call', () => {
    const a = snapshots()
    a.dev[0].wins[0].x = -999
    expect(snapshots().dev[0].wins[0].x).toBe(566)
    expect(initialShell().sets.dev).not.toBe(initialShell().sets.dev)
  })
})
