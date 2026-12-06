import { beforeEach, describe, expect, it } from 'vitest'
import { children, trash } from '../../apps/files/filesEngine'
import { createManualScheduler, type Scheduler } from '../../sim/scheduler'
import { useFiles } from '../../store/files'
import { useHistory } from '../history/store'
import { createSafeStore, LINE_MS } from './store'

const initial = { history: useHistory.getState(), files: useFiles.getState() }
let sched: Scheduler
let safe: ReturnType<typeof createSafeStore>
const s = () => safe.getState()
const entries = () => useHistory.getState().entries.filter((e) => e.cat === 'System' && e.title.includes('Safe Space'))
const text = () => s().lines.slice(0, s().shown).map((l) => l.t)
const trashFile = (id: string) => useFiles.getState().apply(trash(useFiles.getState().fs, id))

beforeEach(() => {
  useHistory.setState(initial.history, true)
  useFiles.setState(initial.files, true)
  sched = createManualScheduler()
  safe = createSafeStore(sched)
})

describe('safe space', () => {
  it('asks before opening network or files, and device or clip are immediate', () => {
    s().flip('net')
    expect(s().open.net).toBe(false)
    expect(s().ask).toBe('net')
    s().deny()
    expect(s().open.net).toBe(false)
    s().flip('files'); s().allow()
    expect(s().open.files).toBe(true)
    s().flip('device')
    expect(s().open.device).toBe(true)
    s().flip('files')
    expect(s().open.files).toBe(false)
  })

  it('runs once, records once, and all-blocked lines say so', () => {
    s().run(); s().run()
    sched.step(7 * LINE_MS)
    expect(s().phase).toBe('done')
    expect(s().shown).toBe(7)
    expect(entries()).toHaveLength(1)
    expect(entries()[0]).toMatchObject({ title: 'Ran cleanup-tool.sh in Safe Space', detail: 'Exit 1, restricted actions blocked', can: false, cat: 'System' })
    expect(text()).toContain('blocked: connect telemetry.example.net:443')
  })

  it('names what was allowed and counts entries at launch', () => {
    trashFile('f2')
    s().flip('files'); s().allow(); s().flip('net'); s().allow()
    s().run()
    sched.step(7 * LINE_MS)
    const n = children(useFiles.getState().fs, 'downloads').length
    expect(text()).toContain(`read access to ~/Downloads: ${n} entries listed`)
    expect(entries()[0].detail).toBe('Exit 1. Allowed: network, Downloads (read only)')
  })

  it('ignores permission changes while running', () => {
    s().run()
    s().flip('device'); s().flip('net')
    expect(s().open.device).toBe(false)
    expect(s().ask).toBeNull()
  })

  it('stop records once and nothing more follows', () => {
    s().run()
    sched.step(2 * LINE_MS)
    s().stop()
    expect(s().stopped).toBe(true)
    expect(entries()).toHaveLength(1)
    expect(entries()[0].title).toBe('Stopped cleanup-tool.sh in Safe Space')
    expect(entries()[0].detail).toBe('Stopped after 2 of 7 lines')
    sched.step(60000)
    expect(entries()).toHaveLength(1)
    expect(s().shown).toBe(2)
  })

  it('discard needs the confirm, then resets only from gone', () => {
    s().run(); sched.step(7 * LINE_MS)
    s().discard()
    expect(s().phase).toBe('done')
    s().askDiscard(); s().discard()
    expect(s().phase).toBe('gone')
    expect(entries()).toHaveLength(2)
    s().reset()
    expect(s()).toMatchObject({ phase: 'ready', shown: 0, open: { net: false, files: false, device: false, clip: false } })
  })

  it('reset is refused outside gone', () => {
    s().flip('device')
    s().reset()
    expect(s().open.device).toBe(true)
    s().run(); sched.step(7 * LINE_MS)
    s().reset()
    expect(s().phase).toBe('done')
  })

  it('refuses to run a trashed script, then clears the error on the next action', () => {
    trashFile('f1')
    s().run()
    expect(s().phase).toBe('ready')
    expect(s().error).toBe('cleanup-tool.sh is in Trash. Restore it to run it.')
    expect(entries()).toHaveLength(0)
    s().flip('device')
    expect(s().error).toBe('')
  })
})
