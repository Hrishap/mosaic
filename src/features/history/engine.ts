import type { FilesEvent } from '../../apps/files/filesEngine'
import type { PermKey, SoftId } from '../software/fixtures'
import type { SpaceId } from '../../shell/fixtures'
import type { Win } from '../../shell/types'

export const CATEGORIES = ['File', 'AI', 'Agent', 'Software', 'Workspace', 'System'] as const
export type Category = (typeof CATEGORIES)[number]
// Data only, never closures: undoEntry applies it.
export type UndoData = { kind: 'layout'; space: SpaceId; wins: Win[] } | { kind: 'files'; event: FilesEvent } | { kind: 'fix' } | { kind: 'perm'; app: SoftId; key: PermKey; off: boolean } | { kind: 'mode' }
export type Entry = { id: string; time: string; cat: Category; title: string; detail: string; before: string; after: string; can: boolean; why: string; undone: boolean; data?: UndoData }
export type NewEntry = Omit<Entry, 'id' | 'time' | 'undone'>
export type History = { entries: Entry[]; seq: number }

// Said before a layout undo, wherever it is offered with words.
export const LAYOUT_UNDO_NOTE = 'Windows opened or moved into this workspace since are closed. Files are not touched.'

const NOW = '14:20' // the fictional clock

export function add(h: History, e: NewEntry): History {
  const seq = h.seq + 1
  return { entries: [{ ...e, id: `AH-0${seq}`, time: NOW, undone: false }, ...h.entries], seq }
}

export function markUndone(h: History, id: string): History {
  if (!h.entries.some((e) => e.id === id && e.can && !e.undone)) return h
  return { ...h, entries: h.entries.map((e) => (e.id === id ? { ...e, undone: true } : e)) }
}

export const shown = (h: History, filter: Category | 'All'): Entry[] =>
  filter === 'All' ? h.entries : h.entries.filter((e) => e.cat === filter)
