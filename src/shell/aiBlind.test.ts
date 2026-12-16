import { describe, expect, it } from 'vitest'
import { useAgents } from '../features/agents/store'
import { chipsOf } from '../features/ai/store'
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
    useAgents.getState().ownEditor()
    expect(seen()).toEqual({ chips: 1, drop: true })
  })
})
