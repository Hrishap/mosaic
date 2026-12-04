import { create } from 'zustand'
import type { FilesState, Outcome } from '../apps/files/filesEngine'
import { INITIAL } from '../apps/files/fixtures'
import { useHistory } from '../features/history/store'

// One simulated file tree for every Files window. Session only: nothing is saved.
export const useFiles = create<{ fs: FilesState; apply(o: Outcome): { entry?: string } }>()((set) => ({
  fs: INITIAL,
  apply(o) {
    if (!o.ok) return {}
    set({ fs: o.state })
    if (!o.event) return {}
    const { title, detail, before, after } = o.event
    return { entry: useHistory.getState().record({ cat: 'File', title, detail, before, after, can: true, why: 'Undo works while the item is unchanged.', data: { kind: 'files', event: o.event } }) }
  },
}))
