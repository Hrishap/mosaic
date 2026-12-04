import { create } from 'zustand'

// The simulated sample project: whether pulse.test.ts has been edited, and the tests run since. Session only.
export const useProject = create<{ fixed: boolean; ran: boolean; setFixed(v: boolean): void; setRan(): void }>()((set) => ({
  fixed: false,
  ran: false,
  setFixed: (fixed) => set({ fixed, ran: false }),
  // A run before the fix is the old failing one, so it does not count.
  setRan: () => set((s) => ({ ran: s.fixed })),
}))
