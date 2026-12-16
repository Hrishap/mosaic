// What the workspace windows show of the focused session: pure. Ported from design/source Desktop.dc.html (agView).
import type { AppId } from '../../shell/types'
import { agentName, type AgentData } from './engine'
import { PHASE } from './fixtures'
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

/** Title-tab text of a workspace window, or null for the app's own (Desktop.dc.html window render, `subs`). */
export function subtitleOf(d: AgentData & { fileView: boolean; file: Record<string, string> }, app: AppId): string | null {
  const q = focusOf(d)
  if (!q) return app === 'session' || app === 'project' ? 'no session selected' : null
  if (app === 'agent') return `${agentName(d, q.agent)} · ${q.name}`
  if (app === 'git') return `${q.changes.length} ${q.changes.length === 1 ? 'change' : 'changes'} · ${PROJECTS[q.project].name}`
  if (app === 'project') return PROJECTS[q.project].dir
  if (app === 'session') return PHASE[q.phase][0]
  if (app === 'code' && d.fileView) return fileOf(q, d.file[q.id]).path
  return null
}
