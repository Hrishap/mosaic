import { describe, expect, it } from 'vitest'
import { add, markUndone, shown, type NewEntry } from './engine'
import { seedEntries } from './fixtures'

const sample: NewEntry = { cat: 'File', title: 'Renamed “a”', detail: '~/Notes', before: 'a', after: 'b', can: true, why: 'Undo restores the old name.' }

describe('history engine', () => {
  it('add puts the newest first with the next id and the fictional time', () => {
    const h = add(add({ entries: [], seq: 424 }, sample), { ...sample, title: 'second' })
    expect(h.seq).toBe(426)
    expect(h.entries.map((e) => e.id)).toEqual(['AH-0426', 'AH-0425'])
    expect(h.entries[1]).toMatchObject({ id: 'AH-0425', time: '14:20', undone: false })
  })
  it('markUndone marks a reversible entry once; final, repeated and unknown are no-ops', () => {
    const h = add({ entries: [], seq: 424 }, sample)
    const done = markUndone(h, 'AH-0425')
    expect(done.entries[0].undone).toBe(true)
    expect(h.entries[0].undone).toBe(false)
    expect(markUndone(done, 'AH-0425')).toBe(done)
    expect(markUndone(h, 'AH-9999')).toBe(h)
    const final = add(h, { ...sample, can: false })
    expect(markUndone(final, 'AH-0426')).toBe(final)
  })
  it('shown filters by category', () => {
    const entries = seedEntries()
    expect(shown({ entries, seq: 424 }, 'All')).toEqual(entries)
    expect(shown({ entries, seq: 424 }, 'AI').map((e) => e.id)).toEqual(['AH-0423', 'AH-0417'])
    expect(shown({ entries, seq: 424 }, 'Agent')).toEqual([])
  })
})
