// What the workspace windows show of the focused session: pure. Ported from design/source Desktop.dc.html (agView).
import { PROJECTS } from './scripts'
import type { Change, Session } from './sessions'
import { sourceOf } from './source'

export const focusOf = (d: { sessions: Session[]; focus: string | null }): Session | null => d.sessions.find((q) => q.id === d.focus) ?? null

export function tree(s: Session): { path: string; mark: Change['st'] | null; read: boolean }[] {
  const own = PROJECTS[s.project].tree
  const paths = [...own, ...s.changes.map((c) => c.path).filter((p) => !own.includes(p))]
  return paths.map((path) => ({ path, mark: s.changes.find((c) => c.path === path)?.st ?? null, read: s.read.includes(path) }))
}

export function fileOf(s: Session, chosen?: string): { path: string; change: Change | null; lines: string[] } {
  const path = chosen ?? s.changes[0]?.path ?? s.read[0] ?? PROJECTS[s.project].tree[0]
  return { path, change: s.changes.find((c) => c.path === path) ?? null, lines: sourceOf(s.project, path) }
}

export function totals(s: Session): { added: number; modified: number; deleted: number } {
  const n = (st: Change['st']) => s.changes.filter((c) => c.st === st).length
  return { added: n('A'), modified: n('M'), deleted: n('D') }
}
