// The AI plan runner. Simulated: steps only change the prototype's own stores, and only after approve().
import { useNotify } from '../notify/store'
import { create } from 'zustand'
import { move, type Outcome } from '../../apps/files/filesEngine'
import type { Scheduler } from '../../sim/scheduler'
import { applyPreset, openApp } from '../../shell/engine'
import { aiBlind, APPS } from '../../shell/apps'
import type { AppId, Win } from '../../shell/types'
import { useFiles } from '../../store/files'
import { useIntent } from '../../store/intent'
import { useProject } from '../../store/project'
import { usePreferences } from '../../store/preferences'
import { appScheduler, useShell } from '../../store/shell'
import { undoEntry } from '../../store/undo'
import { LAYOUT_UNDO_NOTE, type History, type NewEntry } from '../history/engine'
import { useHistory } from '../history/store'
import { answer, hidden, missing, route, sentOnly, type Answer, type Chip } from './engine'
import { DESTINATIONS, moveDetail, planFor, type Plan, type Step, type TaskId } from './plans'

export const READ_MS = 1200
export const STEP_MS = 700
const KEEP = 8 // thread messages
const TASK_TEXT: Record<TaskId, string> = { prepare: 'Prepare my DevPulse workspace', organize: 'Organize my Downloads folder', fixtest: 'Fix the failing test' }
const mode = () => usePreferences.getState().ai

export type Phase = 'idle' | 'reading' | 'planned' | 'running' | 'stopped' | 'done'
export type RowState = 'Read only' | 'Needs approval' | 'Skipped' | 'Waiting' | 'Running' | 'Done' | 'Failed' | 'Not run' | 'Undone'
export type Message = { you: true; text: string } | ({ you: false } & Answer)
export type Result = { entry?: string; error?: string }
export type AIState = {
  phase: Phase
  plan: Plan | null
  excluded: Record<string, boolean> // by step id
  results: Record<string, Result> // only steps whose time elapsed
  current: string | null // the running step
  off: Partial<Record<AppId, boolean>> // chips the person pressed: true hidden, false included
  sent: AppId | null // the window sent here: until the panel closes, only it is included unless a chip is pressed
  thread: Message[]
  edit: boolean
  review: boolean
  message: string // after cancel or dismiss
  refused: string[] // undo refusals of this run
  asking: { text: string; task?: TaskId; chosen?: true } | null // a cloud request waiting for permission to send; chosen: picked, not typed
  sentOut: boolean // the current plan came through a send
}
type Actions = {
  submit(text: string): void
  choose(task: TaskId): void
  load(task: TaskId): void
  toggleStep(id: string): void
  toggleChip(app: AppId): void
  only(app: AppId): void
  toggleEdit(): void
  toggleReview(): void
  approve(): void
  stop(): void
  cancel(): void
  interrupt(): void
  allowSend(): void
  refuseSend(): void
  undoRun(): void
}

// What each plan was drawn up from, shown under the answer that introduces it.
const PLANNED_FROM: Record<TaskId, string[]> = {
  prepare: ['Snapshots: DevPulse 14:12', 'Notes: standup-2026-11-27.md'],
  organize: ['Files: ~/Downloads'],
  fixtest: ['Code: tests/pulse.test.ts, src/api/pulse.ts'],
}

// The app a plan is drawn from: once the person hid it, it may be neither cited nor planned from.
const PLAN_SOURCE: Record<TaskId, AppId> = { prepare: 'notes', organize: 'files', fixtest: 'code' }

const isOff = (off: AIState['off'], sent: AIState['sent'], app: AppId) => off[app] ?? (sent !== null && app !== sent)

export const chipsOf = (wins: Win[], off: AIState['off'], sent: AIState['sent'] = null): Chip[] =>
  wins.filter((w) => !w.min && !aiBlind(w.app)).map((w) => {
    const hide = isOff(off, sent, w.app)
    return { app: w.app, name: APPS[w.app].name, sub: APPS[w.app].title, on: !hide, only: hide && !off[w.app] ? APPS[sent!].name : undefined }
  })

export function rows(s: AIState, history: History): (Step & { state: RowState; included: boolean; error?: string })[] {
  return (s.plan?.steps ?? []).map((step) => {
    const included = !s.excluded[step.id]
    const r = s.results[step.id]
    const state: RowState = !included
      ? 'Skipped'
      : r
        ? r.error ? 'Failed' : history.entries.some((e) => e.id === r.entry && e.undone) ? 'Undone' : 'Done'
        : s.phase === 'running'
          ? s.current === step.id ? 'Running' : 'Waiting'
          : s.phase === 'stopped' || s.phase === 'done' || Object.keys(s.results).length ? 'Not run' : step.kind === 'read' ? 'Read only' : 'Needs approval'
    return { ...step, state, included, error: r?.error }
  })
}

// A notification that was asking about this plan is answered by what the person did here.
function answerNote(task: string, answer: string) {
  const n = useNotify.getState()
  for (const x of n.list) if (x.dest.ai === task) n.resolve(x.id, answer)
}
// True while the plan can still be edited and approved.
const awaiting = (s: AIState) => s.phase === 'planned' || (s.phase === 'stopped' && !Object.keys(s.results).length)

const record = (e: NewEntry): Result => ({ entry: useHistory.getState().record(e) })

function testRun(): Result {
  const { fixed, setRan } = useProject.getState()
  setRan()
  const detail = fixed ? 'Tests: 48 passed' : 'Tests: 46 passed, 2 failed'
  return record({ cat: 'AI', title: 'Ran the project tests', detail, before: 'Tests not run', after: detail, can: false, why: 'A test run cannot be undone.' })
}

// Only the file the plan named, still where the plan found it: anything else is a refusal.
function moveStep(step: Step): Result {
  const { fs, apply } = useFiles.getState()
  const n = fs.nodes[step.id]
  const planned = step.title.replace(/^Move /, '')
  const refuse = (why: string): Outcome => ({ ok: false, error: `${why} It was not moved.` })
  const o =
    n.name !== planned ? refuse(`“${planned}” was renamed to “${n.name}” since the plan.`)
    : n.parent !== 'downloads' && n.parent !== 'trash' ? refuse(`“${planned}” is no longer in Downloads.`)
    : step.detail !== moveDetail(fs, step.id) ? refuse('The destination folder changed since the plan.')
    : move(fs, step.id, DESTINATIONS[step.id])
  return o.ok ? { entry: apply(o).entry } : { error: o.error }
}

export function createAIStore(scheduler: Scheduler) {
  let timer = 0
  let before: Phase = 'idle' // the phase a reading returns to when interrupted
  let switching = false // the runner's own workspace switch, which must not interrupt it

  const store = create<AIState & Actions>()((set, get) => {
    const say = (...m: Message[]) => set((s) => ({ thread: [...s.thread, ...m].slice(-KEEP) }))
    const fresh = { excluded: {}, results: {}, current: null, edit: false, review: false, message: '', refused: [] }
    const busy = () => get().phase === 'reading' || get().phase === 'running'

    const read = (then: () => void) => {
      before = get().phase
      set({ phase: 'reading', message: '' })
      timer = scheduler.after(READ_MS, () => {
        set({ phase: before })
        then()
      })
    }

    // Why the task's source may not be read right now, or null. Checked when planning, approving and before each step.
    const blocked = (task: TaskId) => {
      const source = PLAN_SOURCE[task]
      // In session mode the window shows the agent's file, so the person's own app may not be planned from or cited.
      if (aiBlind(source)) return `${APPS[source].name} is showing a session file; choose Your editor.`
      const { off, sent } = get()
      if (!isOff(off, sent, source)) return null
      // The exclusion outlives the chip: a window not open, minimized or in another space has none to press.
      const shell = useShell.getState()
      const { name } = APPS[source]
      const chip = chipsOf(shell.sets[shell.current], off, sent).find((c) => c.app === source)
      const only = off[source] ? undefined : APPS[sent!].name
      return chip ? hidden([name], only)
        : only ? `I cannot plan from ${name} because ${sentOnly(only)}. ${name} has no chip on the left: close this panel, open ${name}, then open MOSAIC AI again.`
        : `You hid ${name} from MOSAIC. Open ${name} so it shows on the left, include it and ask again.`
    }

    const planNow = (task: TaskId, asked?: string, sent = false) => {
      const you: Message[] = asked ? [{ you: true, text: asked }] : []
      const why = blocked(task)
      if (why) return say(...you, { you: false, ...missing(why) })
      const plan = planFor(task, useFiles.getState().fs, useProject.getState().fixed)
      if (!plan) {
        const none = task === 'organize'
          ? { text: 'Downloads has none of those four files any more, so there is nothing to move.', from: ['Files: ~/Downloads'] }
          : { text: 'pulse.test.ts already expects the /v2 path.', from: ['Code: tests/pulse.test.ts'] }
        return say(...you, { you: false, ...none })
      }
      if (asked) {
        const text = task === 'fixtest' ? 'Here is a plan. Nothing changes until you approve the steps below the amber line.'
          : task === 'organize' ? 'Here is a plan for Downloads. Skip any move you do not want.'
          : 'Here is a plan for DevPulse. Skip any step you do not want.'
        say(...you, { you: false, text, from: PLANNED_FROM[task] })
      }
      set({ ...fresh, plan, phase: 'planned', sentOut: sent })
    }

    // Cloud: nothing is read until the person allows it.
    const ask = (a: NonNullable<AIState['asking']>) => set({ asking: a, message: '' })

    const effect = (task: TaskId, step: Step): Result => {
      if (step.id === 'tests') return testRun()
      if (task === 'organize') return moveStep(step)
      const shell = useShell.getState()
      if (step.id === 'open') {
        shell.setLayout('dev', openApp(shell.sets.dev, 'code'))
        useIntent.getState().send({ space: 'dev', app: 'code', file: 'pulse.test.ts' })
      } else if (step.id === 'layout') {
        // Not setSpace: that closes the panel.
        switching = true
        useShell.setState({ current: 'dev', menu: null, drag: null, ghost: null })
        switching = false
        const wins = useShell.getState().sets.dev.map((w) => ({ ...w }))
        useShell.getState().setLayout('dev', applyPreset('build', wins))
        return record({ cat: 'AI', title: 'Applied the Build layout', detail: 'DevPulse', before: 'Previous layout', after: 'Build layout applied', can: true, why: `Undo returns the previous layout only. ${LAYOUT_UNDO_NOTE}`, data: { kind: 'layout', space: 'dev', wins } })
      } else if (step.id === 'edit') {
        if (useProject.getState().fixed) return { error: 'pulse.test.ts already expects the /v2 path.' }
        useProject.getState().setFixed(true)
        return record({ cat: 'AI', title: 'Edited pulse.test.ts', detail: 'Line 18: /v1 → /v2', before: "expects '/v1/repos/r1/pulse'", after: "expects '/v2/repos/r1/pulse'", can: true, why: 'Undo restores line 18 while the file is unchanged.', data: { kind: 'fix' } })
      }
      return {}
    }

    const run = (task: TaskId, queue: Step[]) => {
      const [step, ...rest] = queue
      set({ current: step.id })
      timer = scheduler.after(STEP_MS, () => {
        // A chip can be pressed mid-run.
        const why = blocked(task)
        if (why) {
          set({ phase: 'stopped', current: null })
          return say({ you: false, ...missing(why) })
        }
        const result = effect(task, step)
        set((s) => ({ results: { ...s.results, [step.id]: result } }))
        if (rest.length) run(task, rest)
        else set({ phase: 'done', current: null })
      })
    }

    return {
      ...fresh,
      phase: 'idle',
      plan: null,
      off: {},
      sent: null,
      thread: [],
      asking: null,
      sentOut: false,
      submit(text) {
        const raw = text.trim()
        if (!raw || busy() || get().asking || mode() === 'off') return
        const r = route(raw)
        if (r.type === 'search') return useShell.getState().setLayer('search')
        const cloud = mode() === 'cloud'
        // A plan whose source is hidden is refused before asking.
        if (cloud && r.type === 'plan') {
          const why = blocked(r.task)
          if (why) return say({ you: true, text: raw }, { you: false, ...missing(why) })
        }
        if (cloud) return ask({ text: raw, task: r.type === 'plan' ? r.task : undefined })
        if (r.type === 'plan') return read(() => planNow(r.task, raw))
        read(() => {
          const shell = useShell.getState()
          const { fixed, ran } = useProject.getState()
          say({ you: true, text: raw }, { you: false, ...answer(raw, chipsOf(shell.sets[shell.current], get().off, get().sent), fixed, ran) })
        })
      },
      choose(task) {
        if (busy() || get().asking || mode() === 'off') return
        if (mode() !== 'cloud') return read(() => planNow(task))
        const why = blocked(task)
        if (why) return say({ you: false, ...missing(why) })
        ask({ text: TASK_TEXT[task], task, chosen: true })
      },
      load(task) {
        if (mode() !== 'local') return // off, or cloud: a scene load must not plan without the ask
        scheduler.cancel(timer)
        set({ ...fresh, plan: null, phase: 'idle', sentOut: false })
        planNow(task)
      },
      toggleStep(id) {
        if (awaiting(get())) set((s) => ({ excluded: { ...s.excluded, [id]: !s.excluded[id] } }))
      },
      toggleChip: (app) => set((s) => ({ off: { ...s.off, [app]: !isOff(s.off, s.sent, app) } })),
      // The person's hides are kept for later visits; sending a window is asking for it, so its own hide goes.
      only: (app) => set((s) => ({ sent: app, off: Object.fromEntries(Object.entries(s.off).filter(([a, hid]) => hid && a !== app)) })),
      toggleEdit: () => set((s) => ({ edit: !s.edit })),
      toggleReview: () => set((s) => ({ review: !s.review })),
      approve() {
        const s = get()
        if (!s.plan || !awaiting(s) || s.asking || mode() === 'off') return
        const queue = s.plan.steps.filter((x) => !s.excluded[x.id])
        if (!queue.length) return
        const why = blocked(s.plan.task)
        if (why) return say({ you: false, ...missing(why) })
        set({ phase: 'running', edit: false, review: false, refused: [] })
        answerNote(s.plan.task, 'Approved')
        run(s.plan.task, queue)
      },
      stop() {
        if (get().phase !== 'running') return
        scheduler.cancel(timer)
        set({ phase: 'stopped', current: null })
      },
      cancel() {
        if (get().phase === 'running') return
        scheduler.cancel(timer)
        const { results, plan, phase } = get()
        if (plan && phase === 'planned') answerNote(plan.task, 'Discarded')
        const message = Object.values(results).some((r) => r.entry) ? 'Dismissed. What ran is in Action History.'
          : results.open ? 'Dismissed. Code was opened; nothing else was changed.' // opening leaves no history entry
          : 'Cancelled. Nothing was changed.'
        set({ ...fresh, phase: 'idle', plan: null, message, sentOut: false })
      },
      allowSend() {
        const a = get().asking
        if (!a || mode() !== 'cloud' || busy()) return
        // A window hidden while the box was open: refuse before anything is recorded.
        const why = a.task && blocked(a.task)
        if (why) { set({ asking: null }); return say({ you: false, ...missing(why) }) }
        const shell = useShell.getState()
        const chips = chipsOf(shell.sets[shell.current], get().off, get().sent)
        const detail = chips.filter((c) => c.on).map((c) => c.name).join(', ') || 'No windows'
        useHistory.getState().record({ cat: 'AI', title: 'Sent a request to the cloud model (simulated)', detail, before: 'Request stayed on this computer', after: 'Simulated: nothing really left', can: false, why: 'Data that has left this computer cannot be recalled.' })
        set({ asking: null })
        if (a.task) return read(() => planNow(a.task!, a.chosen ? undefined : a.text, true))
        read(() => {
          const { fixed, ran } = useProject.getState()
          say({ you: true, text: a.text }, { you: false, ...answer(a.text, chips, fixed, ran) })
        })
      },
      refuseSend() {
        if (get().asking) set({ asking: null, message: 'Not sent. Nothing left this computer.' })
      },
      interrupt() {
        if (get().asking) set({ asking: null })
        if (get().phase === 'running') return get().stop()
        if (get().phase !== 'reading') return
        scheduler.cancel(timer)
        set({ phase: before })
      },
      undoRun() {
        if (get().phase !== 'done' && get().phase !== 'stopped') return
        const refused: string[] = []
        // Newest first; anything already undone elsewhere is left alone.
        for (const r of rows(get(), useHistory.getState()).reverse()) {
          const id = get().results[r.id]?.entry
          if (!r.reversible || r.state !== 'Done' || !id) continue
          const u = undoEntry(id)
          if (!u.ok) refused.push(u.error)
        }
        set({ refused })
      },
    }
  })

  // Off drops whatever waits (a finished run keeps its Undo); leaving cloud drops a pending send.
  usePreferences.subscribe((s, p) => {
    if (s.ai === p.ai) return
    if (s.ai !== 'off') return p.ai === 'cloud' ? store.setState({ asking: null }) : undefined
    store.getState().interrupt()
    store.setState({ asking: null })
    const { plan, results } = store.getState()
    if (plan && !Object.keys(results).length) store.setState({ plan: null, phase: 'idle', excluded: {}, edit: false, review: false, current: null, sentOut: false })
  })
  // Every route away from the panel or the workspace goes through the shell store, so it is watched here once.
  useShell.subscribe((s, p) => {
    const closed = p.layer === 'command' && s.layer !== 'command'
    if (closed || (s.current !== p.current && !switching)) store.getState().interrupt()
    if (closed) store.setState({ sent: null })
    if (s.asked && s.asked !== p.asked) store.getState().only(s.asked.app)
  })
  return store
}

export const useAI = createAIStore(appScheduler)
