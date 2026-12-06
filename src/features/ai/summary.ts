// The words on the stopped and done bars. Source: design/source/LayerCommand.dc.html, but counted from what actually ran.
import type { Step, TaskId } from './plans'
import type { RowState } from './store'

// recorded: the detail of the step's Action History entry, if it made one.
export type SummaryRow = { id: string; state: RowState; included: boolean; reversible: boolean; recorded?: string }
export type Summary = { title: string; body: string; undone: boolean; undo: string | null }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// The Reads and Undo lines of Review details, for the included steps only.
export function details(task: TaskId, included: Pick<Step, 'id' | 'kind' | 'title'>[]) {
  const has = (id: string) => included.some((s) => s.id === id)
  if (task === 'organize')
    return included.length
      ? { reads: 'Names and types of files in Downloads', undo: 'Each move can be undone while the file is unchanged.' }
      : { reads: 'None', undo: 'Nothing to undo.' }
  const undo = [has('layout') && 'Layout can be restored.', has('edit') && 'The edit can be undone while the file is unchanged.', has('tests') && 'A test run cannot be undone.']
  return {
    reads: included.filter((s) => s.kind === 'read').map((s) => s.title).join('. ') || 'None',
    undo: undo.filter(Boolean).join(' ') || 'Nothing to undo.',
  }
}

export function summary(task: TaskId, phase: 'stopped' | 'done', rows: SummaryRow[]): Summary {
  const ran = (id: string) => rows.find((r) => r.id === id && r.state === 'Done')
  const count = (state: RowState) => rows.filter((r) => r.state === state).length
  // Undo is offered only for what is reversible, recorded and still in place.
  const live = rows.filter((r) => r.reversible && r.state === 'Done' && r.recorded !== undefined).length
  const undone = live === 0 && count('Undone') > 0
  const undo = !live ? null : task === 'organize' ? `Undo ${plural(live, 'move')}` : task === 'fixtest' ? 'Undo the edit' : 'Undo layout'
  const out = (title: string, body: string) => ({ title, body, undone, undo })

  if (phase === 'stopped') {
    const body = undone ? 'What ran has been undone where possible.'
      : rows.some((r) => r.recorded !== undefined) ? 'The changes marked Done below the approval line are in Action History. The rest did not run.'
      : ran('open') ? 'Code was opened. No file or layout changed and no test ran.'
      : task === 'organize' ? 'No file moved. Nothing on this computer changed.'
      : 'Only reading happened. Nothing on this computer changed.'
    return out(`Stopped after ${count('Done') + count('Undone')} of ${plural(rows.filter((r) => r.included).length, 'step')}`, body)
  }

  const tests = ran('tests')
  const final = tests ? ' The test run cannot be undone.' : ''
  const failed = count('Failed')
  const back = count('Undone')
  const notMoved = failed ? ` ${failed} not moved: the reason is on its step.` : ''
  if (undone) {
    const files = !failed ? 'The files are' : back === 1 ? 'The moved file is' : `The ${back} moved files are`
    return out('Undone', task === 'organize' ? `${files} back in Downloads.${notMoved}` : (task === 'fixtest' ? 'Line 18 expects /v1 again.' : 'The previous layout is back.') + final)
  }
  if (task === 'organize') {
    const moved = count('Done')
    return out(
      moved ? `${plural(moved, 'file')} moved` : 'No files moved',
      (moved ? 'Each move is recorded. Undo them here or later from Action History.' : 'Nothing was moved.') +
        notMoved +
        (back ? ` ${back} undone: back in Downloads.` : ''),
    )
  }
  const passed = tests?.recorded?.includes('48 passed')
  if (task === 'fixtest') {
    if (ran('edit'))
      return out('pulse.test.ts updated', !tests ? 'Tests were not run yet. The edit can be undone.' : `${passed ? 'All 48 tests pass.' : `${tests.recorded}.`} The edit can be undone; the test run cannot.`)
    const why = rows.some((r) => r.id === 'edit' && r.state === 'Failed') ? 'The edit did not run: the reason is on its step.' : 'The edit step was skipped.'
    return out('pulse.test.ts not changed', why + (tests ? ` ${tests.recorded}.${final}` : ''))
  }
  const layout = ran('layout')
  if (!tests) return out('DevPulse is ready', `Tests were not run. ${layout ? 'Layout changes can be undone.' : 'No layout changed.'}`)
  const found = passed ? '48 tests passed.' : '46 tests passed, 2 failed in pulse.test.ts.'
  return out('DevPulse is ready', found + (layout ? ' The layout can be undone; the test run cannot.' : final))
}
