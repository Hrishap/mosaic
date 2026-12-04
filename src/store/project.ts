import { create } from 'zustand'

// The simulated sample project: whether pulse.test.ts has been edited. Session only.
export const useProject = create<{ fixed: boolean; setFixed(v: boolean): void }>()((set) => ({
  fixed: false,
  setFixed: (fixed) => set({ fixed }),
}))
