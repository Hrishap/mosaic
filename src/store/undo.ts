import { revert } from '../apps/files/filesEngine'
import type { UndoData } from '../features/history/engine'
import { useHistory } from '../features/history/store'
import { useFiles } from './files'
import { useProject } from './project'
import { topZ } from '../shell/engine'
import { useShell } from './shell'

export type UndoResult = { ok: true } | { ok: false; error: string }

type PermUndo = Extract<UndoData, { kind: 'perm' }>
// Registered by the software store: importing it here would be a load-order cycle.
let undoPerm: ((data: PermUndo) => UndoResult) | undefined
// Registered by the modes store, for the same reason: the entry id says which switch.
let undoMode: ((entry: string) => UndoResult) | undefined
export function registerModeUndo(fn: (entry: string) => UndoResult) {
  undoMode = fn
}
export function registerUndo(kind: 'perm', fn: (data: PermUndo) => UndoResult) {
  undoPerm = fn
}

// The one place a History entry is undone. A refusal changes nothing and leaves the entry not undone.
export function undoEntry(id: string): UndoResult {
  const e = useHistory.getState().entries.find((x) => x.id === id)
  if (!e) return { ok: false, error: 'That action is not in the history.' }
  if (!e.can) return { ok: false, error: e.why }
  if (e.undone) return { ok: false, error: 'This action was already undone.' }
  switch (e.data?.kind) {
    case 'files': {
      const o = revert(useFiles.getState().fs, e.data.event)
      if (!o.ok) return { ok: false, error: o.error }
      useFiles.getState().apply(o)
      break
    }
    case 'layout': {
      const { space, wins } = e.data
      // The History window the person is undoing from stays open; if none is open, the recorded one comes back.
      const own = useShell.getState().sets[space].filter((w) => w.app === 'ledger')
      const rest = wins.filter((w) => w.app !== 'ledger')
      useShell.getState().setLayout(space, own.length ? [...rest, ...own.map((w) => ({ ...w, z: topZ(rest) }))] : wins)
      break
    }
    case 'fix':
      useProject.getState().setFixed(false)
      break
    case 'mode': {
      const r = undoMode?.(id) ?? { ok: false, error: 'Modes are not loaded.' }
      if (!r.ok) return r
      break
    }
    case 'perm': {
      const r = undoPerm?.(e.data) ?? { ok: false, error: 'Software Center is not loaded.' }
      if (!r.ok) return r
    }
  }
  useHistory.getState().markUndone(id)
  return { ok: true }
}
