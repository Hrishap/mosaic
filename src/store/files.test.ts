import { beforeEach, describe, expect, it } from 'vitest'
import { rename, trash } from '../apps/files/filesEngine'
import { useHistory } from '../features/history/store'
import { useFiles } from './files'
import { undoEntry } from './undo'

const initialHistory = useHistory.getState()
const initialFiles = useFiles.getState()
beforeEach(() => {
  useHistory.setState(initialHistory, true)
  useFiles.setState(initialFiles, true)
})
const entry = (id: string) => useHistory.getState().entries.find((e) => e.id === id)!
const files = () => useFiles.getState().fs

describe('useFiles', () => {
  it('records one File entry per real change, and none for a refusal or a no-op', () => {
    const { entry: id } = useFiles.getState().apply(trash(files(), 'f1'))
    expect(files().nodes.f1.parent).toBe('trash')
    expect(useHistory.getState().entries).toHaveLength(6)
    expect(entry(id!)).toMatchObject({ cat: 'File', can: true, undone: false, why: 'Undo works while the item is unchanged.', data: { kind: 'files', event: { kind: 'trash', id: 'f1' } } })
    expect(useFiles.getState().apply(trash(files(), 'f1'))).toEqual({})
    expect(useFiles.getState().apply(rename(files(), 'f2', 'pulse-v2-design.pdf'))).toEqual({})
    expect(useHistory.getState().entries).toHaveLength(6)
  })
  it('undoEntry restores the file once and records nothing new', () => {
    const { entry: id } = useFiles.getState().apply(trash(files(), 'f1'))
    expect(undoEntry(id!)).toEqual({ ok: true })
    expect(files().nodes.f1.parent).toBe('downloads')
    expect(entry(id!).undone).toBe(true)
    expect(useHistory.getState().entries).toHaveLength(6)
    const after = files()
    expect(undoEntry(id!).ok).toBe(false)
    expect(files()).toBe(after)
  })
  it('a stale rename is refused: nothing changes and the entry stays not undone', () => {
    const { entry: first } = useFiles.getState().apply(rename(files(), 'f1', 'a.sh'))
    useFiles.getState().apply(rename(files(), 'f1', 'b.sh'))
    const before = files()
    expect(undoEntry(first!)).toEqual({ ok: false, error: '“b.sh” has changed since. Nothing was undone.' })
    expect(files()).toBe(before)
    expect(entry(first!).undone).toBe(false)
  })
})
