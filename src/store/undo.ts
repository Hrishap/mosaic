import { useHistory } from '../features/history/store'
import { useShell } from './shell'

export type UndoResult = { ok: true } | { ok: false; error: string }

// The one place a History entry is undone. A refusal changes nothing and leaves the entry not undone.
export function undoEntry(id: string): UndoResult {
  const e = useHistory.getState().entries.find((x) => x.id === id)
  if (!e) return { ok: false, error: 'That action is not in the history.' }
  if (!e.can) return { ok: false, error: e.why }
  if (e.undone) return { ok: false, error: 'This action was already undone.' }
  if (e.data?.kind === 'files') return { ok: false, error: 'Undoing a Files change from History is not built yet. Nothing was changed.' }
  if (e.data) {
    const { space, wins } = e.data
    // The History window the person is undoing from stays open.
    const own = useShell.getState().sets[space].filter((w) => w.app === 'ledger')
    useShell.getState().setLayout(space, [...wins.filter((w) => w.app !== 'ledger'), ...own])
  }
  useHistory.getState().markUndone(id)
  return { ok: true }
}
