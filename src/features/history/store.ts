import { create } from 'zustand'
import { add, markUndone, type History, type NewEntry } from './engine'
import { seedEntries } from './fixtures'

// Session only: nothing is saved.
export const useHistory = create<History & { record(e: NewEntry): string; markUndone(id: string): void }>()((set, get) => ({
  entries: seedEntries(),
  seq: 424,
  record(e) {
    set(add(get(), e))
    return get().entries[0].id
  },
  markUndone: (id) => set(markUndone(get(), id)),
}))
