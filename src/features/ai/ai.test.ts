import { beforeEach, describe, expect, it } from 'vitest'
import { INITIAL } from '../../apps/files/fixtures'
import { move, rename, trash } from '../../apps/files/filesEngine'
import { dropRects } from '../../shell/dropRects'
import { initialShell } from '../../shell/scenes'
import type { AppId } from '../../shell/types'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { useFiles } from '../../store/files'
import { useIntent } from '../../store/intent'
import { useProject } from '../../store/project'
import { usePreferences } from '../../store/preferences'
import { swapScheduler, useShell } from '../../store/shell'
import { undoEntry } from '../../store/undo'
import { useHistory } from '../history/store'
import { answer, route, type Chip } from './engine'
import { planFor } from './plans'
import { chipsOf, createAIStore, READ_MS, rows, STEP_MS } from './store'

const initial = { history: useHistory.getState(), files: useFiles.getState(), project: useProject.getState() }
let sched: Scheduler
let ai: ReturnType<typeof createAIStore>
const shell = () => useShell.getState()
const fs = () => useFiles.getState().fs
const entries = () => useHistory.getState().entries
const added = () => entries().slice(0, entries().length - initial.history.entries.length)
const view = () => rows(ai.getState(), useHistory.getState())
const states = () => view().map((r) => r.state)
const plan = (task: 'prepare' | 'organize' | 'fixtest') => {
  ai.getState().choose(task)
  sched.step(READ_MS)
}
const FOUR = ['f4', 'f5', 'f6', 'f7']
const parents = () => FOUR.map((id) => fs().nodes[id].parent)
const last = () => ai.getState().thread.at(-1)!
const seen = () => chipsOf(shell().sets.dev, ai.getState().off, ai.getState().sent)
const included = () => seen().filter((c) => c.on).map((c) => c.app)
const send = (app: AppId) => {
  shell().setLayer(null)
  shell().askAI(app)
}

beforeEach(() => {
  usePreferences.getState().reset()
  swapScheduler((sched = createManualScheduler()))
  useHistory.setState(initial.history, true)
  useFiles.setState(initial.files, true)
  useProject.setState(initial.project, true)
  useIntent.setState({ intent: null })
  shell().applyScene({ ...initialShell(), layer: 'command' })
  ai = createAIStore(sched)
})

describe('route', () => {
  it('sends commands to plans or search and questions to answers', () => {
    expect(route('organize my downloads')).toEqual({ type: 'plan', task: 'organize' })
    expect(route('fix the failing test')).toEqual({ type: 'plan', task: 'fixtest' })
    expect(route('Prepare my DevPulse workspace')).toEqual({ type: 'plan', task: 'prepare' })
    expect(route('what is failing?')).toEqual({ type: 'answer' })
    expect(route('find the login screenshot')).toEqual({ type: 'search' })
    expect(route('hello there')).toEqual({ type: 'answer' })
  })
})

describe('planFor', () => {
  it('lists only the files still in Downloads, and nothing when there is nothing to do', () => {
    expect(planFor('organize', INITIAL, false)!.title).toBe('Move four files to where their kind already lives')
    const o = trash(INITIAL, 'f4')
    if (!o.ok) throw new Error(o.error)
    expect(planFor('organize', o.state, false)!.steps.map((s) => s.id)).toEqual(['f5', 'f6', 'f7'])
    expect(planFor('organize', o.state, false)!.title).toBe('Move three files to where their kind already lives')
    const none = FOUR.reduce((s, id) => { const t = trash(s, id); return t.ok ? t.state : s }, INITIAL)
    expect(planFor('organize', none, false)).toBeNull()
    expect(planFor('fixtest', INITIAL, true)).toBeNull()
    expect(planFor('prepare', INITIAL, true)!.note).not.toContain('failing')
  })
})

describe('gate', () => {
  it('changes nothing until approved, then runs once however often Approve is pressed', () => {
    ai.getState().choose('organize')
    expect(ai.getState().phase).toBe('reading')
    sched.step(READ_MS)
    expect(ai.getState().phase).toBe('planned')
    expect(states()).toEqual(Array(4).fill('Needs approval'))
    sched.step(60000)
    expect(fs()).toBe(INITIAL)
    expect(added()).toEqual([])
    ai.getState().approve()
    ai.getState().approve()
    expect(states()).toEqual(['Running', 'Waiting', 'Waiting', 'Waiting'])
    sched.step(STEP_MS - 1)
    expect(fs()).toBe(INITIAL)
    ai.getState().approve()
    sched.step(1 + 3 * STEP_MS)
    expect(ai.getState().phase).toBe('done')
    expect(added().map((e) => e.cat)).toEqual(Array(4).fill('File'))
    expect(parents()).toEqual(['design', 'docs', 'finance', 'meetings'])
    ai.getState().approve()
    sched.step(60000)
    expect(added()).toHaveLength(4)
    ai.getState().undoRun()
    ai.getState().undoRun()
    expect(parents()).toEqual(Array(4).fill('downloads'))
    expect(states()).toEqual(Array(4).fill('Undone'))
    expect(ai.getState().refused).toEqual([])
  })
  it('does not approve with every step excluded, and skips an excluded one', () => {
    plan('organize')
    FOUR.forEach((id) => ai.getState().toggleStep(id))
    ai.getState().approve()
    expect(ai.getState().phase).toBe('planned')
    ;['f4', 'f5', 'f7'].forEach((id) => ai.getState().toggleStep(id))
    ai.getState().approve()
    sched.step(60000)
    expect(states()).toEqual(['Done', 'Done', 'Skipped', 'Done'])
    expect(fs().nodes.f6.parent).toBe('downloads')
  })
  it('ignores approve with no plan or while reading', () => {
    ai.getState().approve()
    ai.getState().choose('organize')
    ai.getState().approve()
    sched.step(60000)
    expect(ai.getState().phase).toBe('planned')
    expect(fs()).toBe(INITIAL)
  })
  it('loads a plan with no reading stage', () => {
    ai.getState().load('prepare')
    expect(ai.getState().phase).toBe('planned')
    expect(states()).toEqual(['Read only', 'Read only', 'Needs approval', 'Needs approval'])
    ai.getState().approve()
    useProject.getState().setFixed(true)
    ai.getState().load('fixtest')
    sched.step(60000)
    expect(ai.getState()).toMatchObject({ phase: 'idle', plan: null })
    expect(added()).toEqual([])
  })
})

describe('Downloads changed after planning', () => {
  const run = (change: () => void) => {
    plan('organize')
    change()
    ai.getState().approve()
    sched.step(60000)
    expect(states()).toEqual(['Done', 'Failed', 'Done', 'Done'])
    expect(ai.getState().phase).toBe('done')
    return view()[1].error
  }
  it('fails a trashed file with the reason', () => {
    expect(run(() => useFiles.getState().apply(trash(fs(), 'f5')))).toBe('This item cannot be moved.')
    expect(fs().nodes.f5.parent).toBe('trash')
  })
  it('fails a renamed file and leaves it', () => {
    expect(run(() => useFiles.getState().apply(rename(fs(), 'f5', 'mine.md')))).toContain('renamed to “mine.md”')
    expect(fs().nodes.f5.parent).toBe('downloads')
  })
  it('fails a file moved elsewhere and leaves it', () => {
    expect(run(() => useFiles.getState().apply(move(fs(), 'f5', 'documents')))).toContain('no longer in Downloads')
    expect(fs().nodes.f5.parent).toBe('documents')
  })
  it('fails when the destination was renamed', () => {
    expect(run(() => useFiles.getState().apply(rename(fs(), 'docs', 'old')))).toContain('destination folder changed')
    expect(fs().nodes.f5.parent).toBe('downloads')
  })
  it('never overwrites a taken name', () => {
    const taken = { ...fs().nodes.f5, id: 'other', parent: 'docs' }
    expect(run(() => useFiles.setState({ fs: { ...fs(), nodes: { ...fs().nodes, other: taken } } }))).toBe('There is already something called “pulse-api-notes.md” in docs.')
    expect(fs().nodes.other.parent).toBe('docs')
    expect(fs().nodes.f5.parent).toBe('downloads')
  })
})

describe('stopping', () => {
  const half = () => {
    plan('organize')
    ai.getState().approve()
    sched.step(2 * STEP_MS)
  }
  const frozen = () => {
    const tree = fs()
    sched.step(60000)
    expect(fs()).toBe(tree)
    expect(added().filter((e) => e.cat === 'File')).toHaveLength(2)
    expect(ai.getState().phase).toBe('stopped')
    expect(states()).toEqual(['Done', 'Done', 'Not run', 'Not run'])
    ai.getState().approve()
    sched.step(60000)
    expect(added().filter((e) => e.cat === 'File')).toHaveLength(2)
  }
  it('keeps what ran', () => { half(); ai.getState().stop(); frozen() })
  it('interrupt then a workspace switch', () => { half(); ai.getState().interrupt(); shell().setSpace('study'); frozen() })
  it.each([
    ['closing the layer', () => shell().setLayer(null)],
    ['another layer', () => shell().setLayer('search')],
    ['opening an app', () => shell().open('files')],
    ['a side panel', () => shell().setPanel('arrange')],
    ['switching workspace', () => shell().setSpace('study')],
    ['restoring a snapshot', () => shell().restore('dev', 1)],
  ])('stops on %s', (_, leave) => { half(); leave(); frozen() })
  it('unrun steps stay Not run while a later question is read', () => {
    half()
    ai.getState().stop()
    ai.getState().submit('what is open?')
    expect(ai.getState().phase).toBe('reading')
    expect(states()).toEqual(['Done', 'Done', 'Not run', 'Not run'])
  })
  it('stopped with nothing run can be approved again, or cancelled', () => {
    plan('organize')
    ai.getState().approve()
    ai.getState().stop()
    expect(states()).toEqual(Array(4).fill('Not run'))
    ai.getState().approve()
    expect(ai.getState().phase).toBe('running')
    ai.getState().stop()
    ai.getState().cancel()
    expect(ai.getState()).toMatchObject({ phase: 'idle', plan: null, message: 'Cancelled. Nothing was changed.' })
  })
  it('dismissing after a change points at History', () => {
    half()
    ai.getState().stop()
    ai.getState().cancel()
    expect(ai.getState().message).toBe('Dismissed. What ran is in Action History.')
  })
  it('interrupted reading adds nothing and returns to the previous phase', () => {
    ai.getState().choose('organize')
    shell().setLayer(null)
    sched.step(60000)
    expect(ai.getState()).toMatchObject({ phase: 'idle', plan: null, thread: [] })
    shell().setLayer('command')
    plan('organize')
    ai.getState().submit('what is failing?')
    ai.getState().interrupt()
    sched.step(60000)
    expect(ai.getState()).toMatchObject({ phase: 'planned', thread: [] })
  })
})

describe('undo', () => {
  it('reverses each change once when History got there first', () => {
    plan('organize')
    ai.getState().approve()
    sched.step(60000)
    expect(undoEntry(ai.getState().results.f4.entry!).ok).toBe(true)
    expect(states()).toEqual(['Undone', 'Done', 'Done', 'Done'])
    ai.getState().undoRun()
    expect(ai.getState().refused).toEqual([])
    expect(states()).toEqual(Array(4).fill('Undone'))
    expect(parents()).toEqual(Array(4).fill('downloads'))
  })
  it('reports a refusal and leaves that row Done', () => {
    plan('organize')
    ai.getState().approve()
    sched.step(60000)
    useFiles.getState().apply(rename(fs(), 'f5', 'mine.md'))
    ai.getState().undoRun()
    expect(states()).toEqual(['Undone', 'Done', 'Undone', 'Undone'])
    expect(ai.getState().refused).toEqual(['“mine.md” has changed since. Nothing was undone.'])
  })
})

describe('fixtest', () => {
  it('edits after approval; the test run cannot be undone', () => {
    plan('fixtest')
    sched.step(60000)
    expect(useProject.getState().fixed).toBe(false)
    ai.getState().approve()
    sched.step(60000)
    expect(useProject.getState()).toMatchObject({ fixed: true, ran: true })
    const [tests, edit] = added()
    expect(tests).toMatchObject({ cat: 'AI', title: 'Ran the project tests', detail: 'Tests: 48 passed', can: false, why: 'A test run cannot be undone.' })
    expect(edit).toMatchObject({ title: 'Edited pulse.test.ts', data: { kind: 'fix' } })
    ai.getState().undoRun()
    expect(useProject.getState().fixed).toBe(false)
    expect(states()).toEqual(['Done', 'Undone', 'Done'])
    expect(added().find((e) => e.id === tests.id)!.undone).toBe(false)
  })
  it('does not record an edit that is already there', () => {
    plan('fixtest')
    useProject.getState().setFixed(true)
    ai.getState().approve()
    sched.step(60000)
    expect(states()).toEqual(['Done', 'Failed', 'Done'])
    expect(added()).toHaveLength(1)
  })
  it('says there is nothing to do', () => {
    useProject.getState().setFixed(true)
    ai.getState().submit('fix the pulse test')
    sched.step(READ_MS)
    expect(last()).toMatchObject({ you: false, text: 'pulse.test.ts already expects the /v2 path.' })
    expect(ai.getState()).toMatchObject({ phase: 'idle', plan: null })
  })
})

describe('prepare', () => {
  it('opens Code, applies Build in DevPulse without closing the panel, runs tests; layout undoes', () => {
    shell().setSpace('study')
    shell().setLayer('command')
    const dev = shell().sets.dev
    plan('prepare')
    ai.getState().approve()
    sched.step(STEP_MS)
    expect(shell().sets.dev).toBe(dev)
    sched.step(STEP_MS)
    expect(useIntent.getState().intent).toEqual({ space: 'dev', app: 'code', file: 'pulse.test.ts' })
    expect(shell().current).toBe('study')
    expect(added()).toEqual([])
    sched.step(2 * STEP_MS)
    expect(ai.getState().phase).toBe('done')
    expect(shell()).toMatchObject({ current: 'dev', layer: 'command' })
    expect(shell().sets.dev.find((w) => w.app === 'code')).toMatchObject({ x: 16, w: 808 })
    expect(added().map((e) => [e.title, e.detail, e.can])).toEqual([
      ['Ran the project tests', 'Tests: 46 passed, 2 failed', false],
      ['Applied the Build layout', 'DevPulse', true],
    ])
    ai.getState().undoRun()
    expect(shell().sets.dev.find((w) => w.app === 'code')).toMatchObject({ x: 36, w: 756 })
    expect(states()).toEqual(['Done', 'Done', 'Undone', 'Done'])
  })
})

describe('thread', () => {
  it('never offers Settings to the AI: no chip and no drop target', () => {
    shell().openSettings()
    expect(chipsOf(shell().sets.dev, {}).map((c) => c.app)).not.toContain('settings')
    expect(dropRects('dev', 'settings').map((r) => r.id)).toEqual(['study', 'reel'])
  })
  it('derives chips from the visible windows of the current workspace', () => {
    expect(chipsOf(shell().sets.dev, {}).map((c) => c.name)).toEqual(['Browser', 'Terminal', 'Code'])
    ai.getState().only('term')
    expect(seen().filter((c) => c.on).map((c) => c.app)).toEqual(['term'])
    ai.getState().toggleChip('term')
    expect(seen().some((c) => c.on)).toBe(false)
  })
  it.each(['why is the test failing?', 'what does getPulse do?', 'how are you?'])('with every chip hidden, "%s" names what is hidden', (q) => {
    chipsOf(shell().sets.dev, {}).forEach((c) => ai.getState().toggleChip(c.app))
    ai.getState().submit(q)
    sched.step(READ_MS)
    expect(last()).toMatchObject({ you: false, from: [], warn: true })
    expect(last().text).toContain('hidden')
    expect(last()).not.toHaveProperty('offer')
    expect(ai.getState()).toMatchObject({ phase: 'idle', plan: null })
  })
  it('answers with sources and offers the fix', () => {
    ai.getState().submit('why is the test failing?')
    sched.step(READ_MS)
    expect(last()).toMatchObject({ from: ['pulse.ts, pulse.test.ts', 'Terminal: npm test'], offer: 'fixtest' })
  })
  it.each([false, true])('says nothing about the code when only Terminal is included (fixed: %s)', (fixed) => {
    const chips: Chip[] = chipsOf(shell().sets.dev, { code: true })
    expect(answer('why is the test failing?', chips, fixed)).toEqual({ text: 'I cannot see Code right now because it is hidden on the left. Include it and ask again.', from: [], warn: true })
    expect(answer('why is the test failing?', chips.filter((c) => c.app !== 'code'), fixed)).toEqual({ text: 'No editor is open in this space, so I cannot read the code.', from: [], warn: true })
  })
  it('never calls a passed run pending', () => {
    const chips: Chip[] = chipsOf(shell().sets.dev, {})
    expect(answer('did the tests pass?', chips, true).text).toContain('Run npm test to confirm')
    expect(answer('did the tests pass?', chips, true, true).text).toContain('all 48 tests pass')
  })
  it('cites only Code after the fix: a run the AI made never shows in Terminal', () => {
    plan('fixtest')
    ai.getState().approve()
    sched.step(60000)
    ai.getState().submit('did the tests pass?')
    sched.step(READ_MS)
    expect(last()).toMatchObject({ from: ['Code'] })
    expect((last() as { text: string }).text).toContain('all 48 tests pass')
  })
  it('plans from a typed command, keeps eight messages, and opens Search for find', () => {
    ai.getState().submit('organize my downloads')
    sched.step(READ_MS)
    expect(ai.getState().phase).toBe('planned')
    expect(last().text).toBe('Here is a plan for Downloads. Skip any move you do not want.')
    for (let i = 0; i < 5; i++) { ai.getState().submit('what is open?'); sched.step(READ_MS) }
    expect(ai.getState().thread).toHaveLength(8)
    ai.getState().submit('find the login screenshot')
    expect(shell().layer).toBe('search')
  })
})

describe('honest messages', () => {
  it('cancel after prepare opened Code does not claim nothing changed', () => {
    plan('prepare')
    ai.getState().toggleStep('snapshot')
    ai.getState().approve()
    sched.step(STEP_MS)
    ai.getState().stop()
    ai.getState().cancel()
    expect(ai.getState().message).toBe('Dismissed. Code was opened; nothing else was changed.')
  })
  it('does not say windows are hidden when none are open, and every answer cites or says what is missing', () => {
    expect(answer('what can you see', [], false)).toMatchObject({ text: 'Nothing. No windows are open in this space.', warn: true })
    expect(answer('what can you see', [{ app: 'code', name: 'Code', sub: '', on: true }], false).from).toEqual(['Code'])
    for (const t of ['organize my downloads', 'fix the failing test', 'prepare my devpulse workspace']) {
      ai.getState().submit(t)
      sched.step(READ_MS)
      expect(last()).toMatchObject({ you: false })
      expect((last() as { from: string[] }).from.length).toBeGreaterThan(0)
    }
  })
})

describe('plans never cite a hidden window', () => {
  it('prepare names the note and still plans with Notes minimized when nothing was hidden', () => {
    expect(shell().sets.dev.find((w) => w.app === 'notes')?.min).toBe(true)
    ai.getState().submit('prepare my devpulse workspace')
    sched.step(READ_MS)
    expect(ai.getState().phase).toBe('planned')
    expect(last()).toMatchObject({ from: ['Snapshots: DevPulse 14:12', 'Notes: standup-2026-11-27.md'] })
  })
  const gone = [
    ['minimized', () => shell().minimize('code')],
    ['left behind in another space', () => (shell().setSpace('study'), shell().setLayer('command'))],
  ] as const
  for (const [how, leave] of gone) {
    it(`stays blocked after the hidden window is ${how}, and says how to include it`, () => {
      ai.getState().toggleChip('code')
      leave()
      plan('fixtest')
      expect(ai.getState().plan).toBeNull()
      expect(last()).toMatchObject({ text: 'You hid Code from MOSAIC. Open Code so it shows on the left, include it and ask again.', from: [], warn: true })
    })
  }
  const cases = [
    ['code', 'Code', 'fix the failing test', 'fixtest'],
    ['files', 'Files', 'organize my downloads', 'organize'],
    ['notes', 'Notes', 'prepare my devpulse workspace', 'prepare'],
  ] as const
  for (const [app, name, text, task] of cases) {
    it(`${name} hidden: asking or choosing ${task} says so and makes no plan`, () => {
      shell().open(app)
      shell().setLayer('command')
      ai.getState().toggleChip(app)
      const missing = { you: false, text: `I cannot see ${name} right now because it is hidden on the left. Include it and ask again.`, from: [], warn: true }
      for (const go of [() => ai.getState().submit(text), () => ai.getState().choose(task)]) {
        go()
        sched.step(READ_MS)
        expect(ai.getState()).toMatchObject({ plan: null, phase: 'idle' })
        expect(last()).toEqual(missing)
      }
      ai.getState().toggleChip(app)
      plan(task)
      expect(ai.getState().phase).toBe('planned')
    })
  }
})

describe('approval rechecks the source', () => {
  const nothingRan = () => {
    sched.step(60000)
    expect(added()).toEqual([])
    expect(ai.getState().results).toEqual({})
    expect(useProject.getState()).toMatchObject({ fixed: false, ran: false })
  }
  it.each([['prepare', 'notes', 'Notes'], ['fixtest', 'code', 'Code']] as const)('%s is not approved after its chip is pressed', (task, app, name) => {
    shell().open(app)
    shell().setLayer('command')
    plan(task)
    const held = ai.getState().plan
    ai.getState().toggleChip(app)
    ai.getState().approve()
    expect(ai.getState()).toMatchObject({ phase: 'planned', plan: held })
    expect(last()).toEqual({ you: false, text: `I cannot see ${name} right now because it is hidden on the left. Include it and ask again.`, from: [], warn: true })
    nothingRan()
    ai.getState().toggleChip(app)
    ai.getState().approve()
    expect(ai.getState().phase).toBe('running')
  })
  it.each(['prepare', 'fixtest'] as const)('%s is not approved after another window is sent', (task) => {
    plan(task)
    const held = ai.getState().plan
    send('term')
    ai.getState().approve()
    expect(ai.getState()).toMatchObject({ phase: 'planned', plan: held })
    expect((last() as { text: string }).text).toContain('only Terminal was included when you sent it here')
    nothingRan()
  })
  it('a stopped plan with nothing run is not re-approved', () => {
    plan('fixtest')
    ai.getState().approve()
    ai.getState().stop()
    ai.getState().toggleChip('code')
    ai.getState().approve()
    expect(ai.getState().phase).toBe('stopped')
    nothingRan()
  })
  it('hiding the source mid-run stops before the next step', () => {
    plan('fixtest')
    ai.getState().approve()
    sched.step(STEP_MS)
    ai.getState().toggleChip('code')
    sched.step(60000)
    expect(states()).toEqual(['Done', 'Not run', 'Not run'])
    expect(ai.getState().phase).toBe('stopped')
    expect((last() as { text: string }).text).toContain('I cannot see Code')
    expect(added()).toEqual([])
    expect(useProject.getState().fixed).toBe(false)
  })
})

describe('a window sent to MOSAIC AI', () => {
  const frames = () => shell().sets.dev.map(({ app, x, y, w, h, max, min }) => ({ app, x, y, w, h, max, min }))
  const dragToAI = () => {
    shell().setLayer(null)
    const r = dropRects('dev', 'code').find((t) => t.id === 'ai')!
    shell().startDrag('term', 'move', { x: 300, y: 100, rl: 0, rt: 0 }, 1.25)
    shell().moveDrag({ x: (r.x + r.w / 2 + 68) * 1.25, y: (r.y + r.h / 2) * 1.25 })
    expect(shell().drag!.over).toBe('ai')
    expect(shell().ghost).toBeNull()
  }

  it('releasing over the target moves nothing, opens the panel and includes only that window', () => {
    const before = frames()
    dragToAI()
    shell().endDrag()
    expect(frames()).toEqual(before)
    expect(shell()).toMatchObject({ drag: null, ghost: null, layer: 'command', toast: null })
    expect(included()).toEqual(['term'])
    expect(ai.getState()).toMatchObject({ phase: 'idle', plan: null })
  })

  it('cancelling over the target opens nothing and includes everything still', () => {
    const before = frames()
    dragToAI()
    shell().cancelDrag()
    expect(frames()).toEqual(before)
    expect(shell().layer).toBeNull()
    expect(included()).toEqual(['web', 'term', 'code'])
  })

  const only = 'only Terminal was included when you sent it here'

  it('never says the person hid a window they did not hide', () => {
    send('term')
    plan('fixtest')
    expect(ai.getState().plan).toBeNull()
    expect(last()).toEqual({ you: false, text: `I cannot see Code because ${only}. Include it on the left and ask again.`, from: [], warn: true })
    ai.getState().submit('why is the test failing?')
    sched.step(READ_MS)
    expect(last().text).toBe(`I cannot see Code because ${only}. Include it on the left and ask again.`)
    ai.getState().toggleChip('code')
    plan('fixtest')
    expect(ai.getState().phase).toBe('planned')
  })

  it.each([['organize', 'Files'], ['prepare', 'Notes']] as const)('%s with no chip to press says how to include %s, and that works', (task, name) => {
    send('term')
    plan(task)
    expect(ai.getState().plan).toBeNull()
    expect(last().text).toBe(`I cannot plan from ${name} because ${only}. ${name} has no chip on the left: close this panel, open ${name}, then open MOSAIC AI again.`)
    shell().setLayer(null)
    shell().open(name.toLowerCase() as AppId)
    shell().setLayer('command')
    plan(task)
    expect(ai.getState().phase).toBe('planned')
  })

  it('says "you hid" only for the app whose chip the person pressed', () => {
    send('term')
    ai.getState().toggleChip('code') // include
    ai.getState().toggleChip('code') // hide again: now their own choice
    shell().minimize('code')
    plan('fixtest')
    expect(last().text).toBe('You hid Code from MOSAIC. Open Code so it shows on the left, include it and ask again.')
    plan('organize')
    expect(last().text).toContain(only)
    expect(last().text).not.toContain('You hid')
  })

  it('ends with the visit: the next opening keeps only the choices the person made', () => {
    ai.getState().toggleChip('web')
    send('term')
    expect(included()).toEqual(['term'])
    shell().setLayer(null)
    shell().setLayer('command')
    expect(included()).toEqual(['term', 'code'])
    plan('organize')
    expect(ai.getState().phase).toBe('planned')
  })

  it('includes a window the person had hidden, because they sent it', () => {
    ai.getState().toggleChip('term')
    send('term')
    expect(included()).toEqual(['term'])
  })

  it('does not blame the send once the sent chip itself is hidden by the person', () => {
    send('term')
    ai.getState().toggleChip('term')
    ai.getState().submit('why is the test failing?')
    sched.step(READ_MS)
    expect(last().text).toBe('I cannot see Code or Terminal right now because they are hidden on the left. Include one of them and ask again.')
  })

  it('leaves a plan and thread from earlier as they were, unapproved', () => {
    ai.getState().submit('organize my downloads')
    sched.step(READ_MS)
    const { plan: held, thread } = ai.getState()
    const before = parents()
    send('term')
    sched.step(60000)
    expect(ai.getState()).toMatchObject({ phase: 'planned', plan: held, thread })
    expect(parents()).toEqual(before)
  })
})

describe('cloud and disabled states', () => {
  const setAi = (ai: 'local' | 'cloud' | 'off') => usePreferences.getState().set({ ai })
  const sent = () => added().filter((e) => e.title.startsWith('Sent a request'))

  it('cloud asks before reading; allowing twice records once and plans', () => {
    setAi('cloud')
    ai.getState().submit('organize my downloads')
    expect(ai.getState().asking).toMatchObject({ text: 'organize my downloads', task: 'organize' })
    sched.step(60000)
    expect(ai.getState().plan).toBeNull()
    expect(added()).toHaveLength(0)
    ai.getState().allowSend()
    ai.getState().allowSend()
    sched.step(READ_MS)
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({ can: false, detail: 'Browser, Terminal, Code' })
    expect(ai.getState()).toMatchObject({ phase: 'planned', sentOut: true, asking: null })
    ai.getState().approve()
    sched.step(STEP_MS * 4)
    expect(sent()).toHaveLength(1) // approving sends nothing more
  })

  it('allowing a send whose source was hidden meanwhile refuses and records nothing', () => {
    setAi('cloud')
    ai.getState().choose('organize')
    expect(ai.getState().asking).not.toBeNull()
    ai.getState().toggleChip('files')
    ai.getState().allowSend()
    expect(sent()).toHaveLength(0)
    expect(ai.getState().asking).toBeNull()
    expect(last()).toMatchObject({ warn: true })
  })

  it('answers after an allowed send, and refusing records nothing', () => {
    setAi('cloud')
    ai.getState().submit('why is the test failing?')
    ai.getState().allowSend()
    sched.step(READ_MS)
    expect(sent()).toHaveLength(1)
    expect(ai.getState().thread).toHaveLength(2)
    ai.getState().submit('what is failing?')
    ai.getState().refuseSend()
    expect(ai.getState().asking).toBeNull()
    expect(ai.getState().message).toBe('Not sent. Nothing left this computer.')
    expect(sent()).toHaveLength(1)
  })

  it('searches without asking, refuses a hidden source before asking, drops asking on interrupt or leaving cloud', () => {
    setAi('cloud')
    ai.getState().submit('find the login screenshot')
    expect(shell().layer).toBe('search')
    expect(ai.getState().asking).toBeNull()
    shell().setLayer('command')
    ai.getState().toggleChip('files')
    ai.getState().submit('organize my downloads')
    expect(ai.getState().asking).toBeNull()
    expect(last()).toMatchObject({ warn: true })
    ai.getState().toggleChip('files')
    ai.getState().choose('organize')
    expect(ai.getState().asking).toMatchObject({ chosen: true })
    ai.getState().interrupt()
    expect(ai.getState().asking).toBeNull()
    ai.getState().choose('organize')
    setAi('local')
    expect(ai.getState().asking).toBeNull()
  })

  it('turning off while asking drops asking and records nothing', () => {
    setAi('cloud')
    ai.getState().submit('why is the test failing?')
    expect(ai.getState().asking).not.toBeNull()
    setAi('off')
    expect(ai.getState().asking).toBeNull()
    expect(sent()).toHaveLength(0)
  })

  it('turning off during a run stops it and keeps what ran with its Undo', () => {
    plan('organize')
    ai.getState().approve()
    sched.step(STEP_MS)
    expect(ai.getState().phase).toBe('running')
    setAi('off')
    expect(ai.getState().phase).toBe('stopped')
    const ran = added().length
    expect(ran).toBeGreaterThan(0)
    sched.step(STEP_MS * 4)
    expect(added()).toHaveLength(ran)
    ai.getState().undoRun()
    expect(parents().filter((p) => p === 'downloads')).toHaveLength(4)
  })

  it('load in cloud mode builds no plan without the ask', () => {
    setAi('cloud')
    ai.getState().load('organize')
    sched.step(60000)
    expect(ai.getState().plan).toBeNull()
    expect(ai.getState().phase).toBe('idle')
  })

  it('off does nothing, drops a waiting plan, and keeps a finished run with its Undo', () => {
    plan('organize')
    setAi('off')
    expect(ai.getState().plan).toBeNull()
    ai.getState().approve()
    ai.getState().submit('organize my downloads')
    ai.getState().choose('organize')
    ai.getState().load('organize')
    sched.step(60000)
    expect(added()).toHaveLength(0)
    expect(ai.getState().plan).toBeNull()
    setAi('local')
    plan('organize')
    ai.getState().approve()
    sched.step(STEP_MS * 4)
    expect(ai.getState().phase).toBe('done')
    setAi('off')
    expect(ai.getState().plan).not.toBeNull()
    ai.getState().undoRun()
    expect(parents()).toEqual(['downloads', 'downloads', 'downloads', 'downloads'])
  })
})
