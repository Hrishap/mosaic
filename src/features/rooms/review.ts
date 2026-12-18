// Review and merge, ported from design/source Desktop.dc.html (rmReview, rmAct, rmFinishMerge). Pure; no merge is real.
import { looksSecret } from '../agents/engine'
import type { Out } from './actions'
import { addEvent, filesOf, gateOf, nameOf, OPEN_STATES, SECRET, stopRoom, testsOf, type Project, type Review, type Room, type Task } from './engine'

type Projects = Record<string, Project>
const NO_MERGE: Room['merge'] = { stage: 'none', ack: false, ok: false, snapshot: '' }
const WORD = { none: 'Not reviewed', accepted: 'Accepted', rejected: 'Rejected', changes: 'Needs changes', conflict: 'Conflict unresolved', open: 'Conflict unresolved' }
const locked = (r: Room) => r.phase === 'merged' || r.phase === 'closed'
const gateNow = (projects: Projects, r: Room) => { const files = filesOf(projects, r); return gateOf(r, files, testsOf(r, files)) }
/** Ready, or only failing tests the person has acknowledged. */
const mergeable = (projects: Projects, r: Room) => { const g = gateNow(projects, r); return g === 'ready' || (g === 'tests' && r.merge.ack) }

/** One decision about one file. Any change drops the merge preview. */
function decide(projects: Projects, r: Room, path: string, patch: Partial<Review>): Out {
  const f = filesOf(projects, r).find((x) => x.path === path)
  if (!f || locked(r)) return r
  const cur = r.review[path] ?? { state: 'none', pick: null, manual: null }
  if (Object.entries(patch).every(([k, x]) => cur[k as keyof Review] === x)) return r
  let n: Room = { ...r, review: { ...r.review, [path]: { ...cur, ...patch } }, merge: NO_MERGE }
  const after = filesOf(projects, n).find((x) => x.path === path)!
  const who = after.chosen === 'manual' ? 'your manual edit' : after.chosen ? `${nameOf(after.props.find((p) => p.tid === after.chosen)!.agent)}’s version` : ''
  n = addEvent(n, '', `You marked ${path}: ${WORD[after.state]}${after.conflict && after.chosen ? ' · using ' + who : ''}`, after.state === 'accepted' ? 'ok' : '')
  return n
}

export const setVerdict = (projects: Projects, r: Room, path: string, state: 'accepted' | 'rejected' | 'changes' | 'none'): Out => decide(projects, r, path, { state })
export const pickVersion = (projects: Projects, r: Room, path: string, pick: string | null): Out => decide(projects, r, path, { pick, state: pick ? 'accepted' : 'open' })

export function saveManual(projects: Projects, r: Room, path: string, text: string): Out {
  if (locked(r)) return r
  if (!text.trim()) return { error: 'The combined result is empty.' }
  if (/^(<{7}|>{7}|={7})/m.test(text)) return { error: 'Remove the conflict markers before saving.' }
  if (looksSecret(text)) return { error: SECRET }
  return decide(projects, r, path, { pick: 'manual', manual: text, state: 'accepted' })
}

export function acceptRest(projects: Projects, r: Room): Out {
  const files = filesOf(projects, r).filter((f) => f.state === 'none' && !f.conflict)
  if (locked(r) || !files.length) return r
  const review = { ...r.review }
  for (const f of files) review[f.path] = { state: 'accepted', pick: null, manual: null }
  return addEvent({ ...r, review, merge: NO_MERGE }, '', `You accepted ${files.length} remaining files without conflicts`, 'ok')
}

export const setRisk = (r: Room): Out => (locked(r) ? r : { ...r, merge: { ...r.merge, ack: !r.merge.ack, stage: 'none', ok: false } })

export function openPreview(projects: Projects, r: Room): Out {
  if (locked(r)) return r
  if (!mergeable(projects, r)) return { error: 'This room is not ready to merge yet.' }
  return addEvent({ ...r, merge: { ...r.merge, stage: 'preview', ok: false } }, '', 'Merge preview opened')
}
export const tickConfirm = (r: Room): Out => (r.merge.stage === 'preview' ? { ...r, merge: { ...r.merge, ok: !r.merge.ok } } : r)
export const backFromPreview = (r: Room): Out => (r.merge.stage === 'preview' ? { ...r, merge: { ...r.merge, stage: 'none', ok: false } } : r)

export function startMerge(projects: Projects, r: Room, fail: boolean): Out {
  if (locked(r)) return r
  if (r.merge.stage !== 'preview' || !r.merge.ok || !mergeable(projects, r)) return { error: 'Open the merge preview and tick the box first.' }
  const snapshot = `pre-merge snapshot of ${r.branch} at ${projects[r.project].head}`
  return addEvent({ ...r, merge: { ...r.merge, stage: 'merging', fail, snapshot } }, '', 'You confirmed the merge')
}

export function finishMerge(projects: Projects, r: Room): Room {
  if (r.merge.stage !== 'merging') return r
  if (r.merge.fail) return addEvent({ ...r, merge: { ...r.merge, stage: 'failed', ok: false } }, '', 'Merge failed: the base branch moved (simulated)', 'err')
  const n = filesOf(projects, r).filter((f) => f.state === 'accepted').length
  return addEvent({ ...r, phase: 'merged', merge: { ...r.merge, stage: 'done' } }, '', `Merged ${n} accepted files into ${r.branch} (simulated)`, 'ok')
}

/** Review again, with every decision kept. */
export function undoMerge(r: Room): Out {
  if (r.phase !== 'merged') return { error: 'Only a merged room can be taken back to review.' }
  const phase = r.tasks.some((t) => t.st === 'stopped' || t.st === 'failed') ? 'stopped' : 'running'
  const { closed: _closed, ...rest } = r // eslint-disable-line @typescript-eslint/no-unused-vars
  return addEvent({ ...rest, phase, merge: NO_MERGE }, '', 'Merge undone: back in review')
}

export const saveSummary = (r: Room): Room => addEvent({ ...r, saved: !r.saved }, '', r.saved ? 'Summary removed from saved rooms' : 'Room summary saved')

export function closeRoom(r: Room): Room {
  const base = r.phase === 'running' ? stopRoom(r, 'Room closed') : r
  return addEvent({ ...base, phase: r.phase === 'merged' ? 'merged' : 'closed', closed: true }, '', 'Room closed')
}

export const unfinishedOf = (r: Room): Task[] => r.tasks.filter((t) => OPEN_STATES.includes(t.st) || t.st === 'stopped' || t.st === 'failed')
