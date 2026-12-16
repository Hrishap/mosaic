import { describe, expect, it } from 'vitest'
import { useAgents } from '../features/agents/store'
import { chipsOf, createAIStore, READ_MS } from '../features/ai/store'
import { createManualScheduler } from '../sim/scheduler'
import { aiBlind } from './apps'
import { dropRects } from './dropRects'
import { openApp } from './engine'

describe('the Code window while it shows a session file', () => {
  it('is hidden from the AI, and visible again with the person’s own editor', () => {
    const code = openApp([], 'code')
    const seen = () => ({ chips: chipsOf(code, {}).length, drop: dropRects('dev', 'code').some((r) => r.id === 'ai') })
    expect(seen()).toEqual({ chips: 1, drop: true })
    useAgents.getState().load('agentsessions')
    useAgents.setState({ fileView: true })
    expect(aiBlind('code')).toBe(true)
    expect(seen()).toEqual({ chips: 0, drop: false })
    const sched = createManualScheduler()
    const ai = createAIStore(sched)
    ai.getState().choose('fixtest')
    sched.step(READ_MS)
    expect(ai.getState().plan).toBeNull()
    expect(ai.getState().thread.at(-1)).toMatchObject({ text: 'Code is showing a session file; choose Your editor.', warn: true })
    useAgents.getState().ownEditor()
    expect(seen()).toEqual({ chips: 1, drop: true })
  })
})
