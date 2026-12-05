import { describe, expect, it } from 'vitest'
import type { RowState } from './store'
import { summary, type SummaryRow } from './summary'

const row = (id: string, state: RowState, reversible = true, detail?: string): SummaryRow => ({ id, state, reversible, recorded: state === 'Done' || state === 'Undone' ? detail ?? id : undefined, included: state !== 'Skipped' })

describe('summary', () => {
  it('counts only moves that happened and offers undo only for those still done', () => {
    const s = summary('organize', 'done', [row('f4', 'Done'), row('f5', 'Failed'), row('f6', 'Skipped'), row('f7', 'Done')])
    expect(s.title).toBe('2 files moved')
    expect(s.body).toContain('1 not moved')
    expect(s.undo).toBe('Undo 2 moves')
    expect(summary('organize', 'done', [row('f4', 'Failed')])).toMatchObject({ title: 'No files moved', undo: null })
    expect(summary('organize', 'done', [row('f4', 'Undone')])).toMatchObject({ title: 'Undone', undone: true, undo: null })
  })
  it('never offers undo for a test run, and reports what the run found', () => {
    const tests = row('tests', 'Done', false, 'Tests: 46 passed, 2 failed')
    const s = summary('prepare', 'done', [row('layout', 'Skipped'), tests])
    expect(s.undo).toBeNull()
    expect(s.body).toBe('46 tests passed, 2 failed in pulse.test.ts. The test run cannot be undone.')
    expect(summary('prepare', 'done', [row('layout', 'Done'), tests]).undo).toBe('Undo layout')
    const fix = summary('fixtest', 'done', [row('edit', 'Undone'), row('tests', 'Done', false, 'Tests: 48 passed')])
    expect(fix).toMatchObject({ title: 'Undone', body: 'Line 18 expects /v1 again. The test run cannot be undone.', undo: null })
    expect(summary('fixtest', 'done', [row('edit', 'Skipped'), tests]).title).toBe('pulse.test.ts not changed')
  })
  it('says what a stopped run did, including a window it opened', () => {
    const opened = { ...row('open', 'Done', false), recorded: undefined }
    const s = summary('prepare', 'stopped', [{ ...opened, id: 'snapshot' }, opened, row('layout', 'Not run'), row('tests', 'Not run', false)])
    expect(s.title).toBe('Stopped after 2 of 4 steps')
    expect(s.body).toBe('Code was opened. No file or layout changed and no test ran.')
    expect(s.undo).toBeNull()
    expect(summary('fixtest', 'stopped', [{ ...row('read', 'Done', false), recorded: undefined }, row('edit', 'Not run')]).body).toBe('Only reading happened. Nothing on this computer changed.')
  })
})
