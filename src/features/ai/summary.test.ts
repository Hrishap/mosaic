import { describe, expect, it } from 'vitest'
import type { RowState } from './store'
import { planFor, type TaskId } from './plans'
import { INITIAL } from '../../apps/files/fixtures'
import { details, summary, type SummaryRow } from './summary'

const row = (id: string, state: RowState, reversible = true, detail?: string): SummaryRow => ({ id, state, reversible, recorded: state === 'Done' || state === 'Undone' ? detail ?? id : undefined, included: state !== 'Skipped' })

describe('details', () => {
  const of = (task: TaskId, ...skip: string[]) => details(task, planFor(task, INITIAL, false)!.steps.filter((s) => !skip.includes(s.id)))
  it('lists only what the included steps read and can undo', () => {
    expect(of('prepare', 'snapshot', 'layout')).toEqual({ reads: 'Open pulse.ts and pulse.test.ts', undo: 'A test run cannot be undone.' })
    expect(of('prepare', 'snapshot', 'open', 'tests')).toEqual({ reads: 'None', undo: 'Layout can be restored.' })
    expect(of('prepare', 'snapshot', 'open', 'layout', 'tests')).toEqual({ reads: 'None', undo: 'Nothing to undo.' })
    expect(of('fixtest', 'edit')).toEqual({ reads: 'Read pulse.test.ts and pulse.ts', undo: 'A test run cannot be undone.' })
    expect(of('fixtest', 'tests').undo).toBe('The edit can be undone while the file is unchanged.')
    expect(of('organize')).toEqual({ reads: 'Names and types of files in Downloads', undo: 'Each move can be undone while the file is unchanged.' })
    expect(of('organize', 'f4', 'f5', 'f6', 'f7')).toEqual({ reads: 'None', undo: 'Nothing to undo.' })
  })
})

describe('summary', () => {
  it('counts only moves that happened and offers undo only for those still done', () => {
    const s = summary('organize', 'done', [row('f4', 'Done'), row('f5', 'Failed'), row('f6', 'Skipped'), row('f7', 'Done')])
    expect(s.title).toBe('2 files moved')
    expect(s.body).toContain('1 not moved')
    expect(s.undo).toBe('Undo 2 moves')
    expect(summary('organize', 'done', [row('f4', 'Failed')])).toMatchObject({ title: 'No files moved', undo: null })
    expect(summary('organize', 'done', [row('f4', 'Undone')])).toMatchObject({ title: 'Undone', undone: true, undo: null })
  })
  it('after undoing a partial run, does not say every file is back', () => {
    expect(summary('organize', 'done', [row('f4', 'Undone'), row('f5', 'Failed'), row('f6', 'Undone')]).body).toBe('The 2 moved files are back in Downloads. 1 not moved: the reason is on its step.')
    expect(summary('organize', 'done', [row('f4', 'Undone'), row('f5', 'Failed'), row('f6', 'Failed')]).body).toBe('The moved file is back in Downloads. 2 not moved: the reason is on its step.')
    expect(summary('organize', 'done', [row('f4', 'Undone')]).body).toBe('The files are back in Downloads.')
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
  it('claims Action History only for changes below the line', () => {
    expect(summary('organize', 'stopped', [row('f4', 'Done'), row('f5', 'Not run')]).body).toBe('The changes marked Done below the approval line are in Action History. The rest did not run.')
  })
  it('says no file moved when an organize run stopped with nothing recorded', () => {
    expect(summary('organize', 'stopped', [row('f4', 'Not run')]).body).toBe('No file moved. Nothing on this computer changed.')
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
