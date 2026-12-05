import { beforeEach, describe, expect, it } from 'vitest'
import { spaceCopy, SPACES } from '../shell/fixtures'
import { useProject } from './project'

const initial = useProject.getState()
beforeEach(() => useProject.setState(initial, true))
const state = () => useProject.getState()

describe('useProject', () => {
  it('a run counts only after the fix, and any change to the file forgets it', () => {
    state().setRan()
    expect(state().ran).toBe(false)
    state().setFixed(true)
    state().setRan()
    expect(state().ran).toBe(true)
    state().setFixed(false)
    expect(state()).toMatchObject({ fixed: false, ran: false })
    state().setFixed(true)
    expect(state().ran).toBe(false)
  })
})

describe('spaceCopy', () => {
  it('DevPulse says failing, then not yet run, then passed', () => {
    expect(spaceCopy('dev', false, false)).toEqual({ sub: SPACES.dev.sub, hint: SPACES.dev.hint })
    expect(spaceCopy('dev', true, false)).toEqual({ sub: 'Development · saved 14:12 · test edited, not yet run', hint: 'pulse.test.ts fixed · run the tests to confirm' })
    expect(spaceCopy('dev', true, true)).toEqual({ sub: 'Development · saved 14:12 · 48 tests passed', hint: 'pulse.test.ts fixed · 48 tests passed' })
  })
  it('other workspaces are untouched', () => {
    expect(spaceCopy('study', true, true)).toEqual({ sub: SPACES.study.sub, hint: SPACES.study.hint })
  })
})
