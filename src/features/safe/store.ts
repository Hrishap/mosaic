// Safe Space: one simulated, temporary environment per session. Nothing really runs or is isolated.
import { create } from 'zustand'
import { children, inTrash } from '../../apps/files/filesEngine'
import type { Scheduler } from '../../sim/scheduler'
import { useFiles } from '../../store/files'
import { appScheduler } from '../../store/shell'
import { useHistory } from '../history/store'
import { PERMS, script, type Perm } from './script'

export const LINE_MS = 450
const BLOCKED: Record<Perm, boolean> = { net: false, files: false, device: false, clip: false }
export const OPEN_NAME: Record<Perm, string> = { net: 'network', files: 'Downloads (read only)', device: 'devices', clip: 'clipboard' }
const LINES = script(BLOCKED, 0).length
const SCRIPT_ID = 'f1' // cleanup-tool.sh

export type SafeState = {
  phase: 'ready' | 'running' | 'done' | 'gone'
  open: Record<Perm, boolean>
  ask: 'net' | 'files' | null
  lines: ReturnType<typeof script>
  shown: number
  stopped: boolean
  kept: boolean
  confirm: boolean
  error: string
}
type Actions = {
  flip(p: Perm): void
  allow(): void
  deny(): void
  run(): void
  stop(): void
  keep(): void
  askDiscard(): void
  cancelDiscard(): void
  discard(): void
  reset(): void
}

const fresh = (): SafeState => ({ phase: 'ready', open: { ...BLOCKED }, ask: null, lines: [], shown: 0, stopped: false, kept: false, confirm: false, error: '' })
const SAY = 'A script that has run cannot be taken back.'

export const createSafeStore = (scheduler: Scheduler) => {
  let timer: number | null = null
  const log = (title: string, detail: string, why = SAY) =>
    useHistory.getState().record({ cat: 'System', title, detail, before: 'Temporary environment', after: detail, can: false, why })
  const clear = () => { if (timer !== null) scheduler.cancel(timer); timer = null }

  return create<SafeState & Actions>()((set, get) => {
    const tick = () => {
      timer = null
      const shown = get().shown + 1
      if (shown < LINES) { set({ shown }); timer = scheduler.after(LINE_MS, tick); return }
      set({ shown, phase: 'done' })
      const allowed = PERMS.filter((p) => get().open[p.id]).map((p) => OPEN_NAME[p.id])
      log('Ran cleanup-tool.sh in Safe Space', allowed.length ? `Exit 1. Allowed: ${allowed.join(', ')}` : 'Exit 1, restricted actions blocked')
    }
    return {
      ...fresh(),
      flip(p) {
        if (get().phase !== 'ready') return
        if (get().open[p]) return set({ open: { ...get().open, [p]: false }, ask: null, error: '' })
        if (p === 'net' || p === 'files') return set({ ask: p, error: '' })
        set({ open: { ...get().open, [p]: true }, error: '' })
      },
      allow() {
        const { ask, phase, open } = get()
        if (ask && phase === 'ready') set({ open: { ...open, [ask]: true }, ask: null, error: '' })
      },
      deny() {
        if (get().ask) set({ ask: null, error: '' })
      },
      run() {
        const { phase, open } = get()
        if (phase !== 'ready') return
        const fs = useFiles.getState().fs
        if (inTrash(fs, SCRIPT_ID)) return set({ error: 'cleanup-tool.sh is in Trash. Restore it to run it.' })
        set({ phase: 'running', ask: null, error: '', shown: 0, stopped: false, lines: script(open, children(fs, 'downloads').length) })
        clear()
        timer = scheduler.after(LINE_MS, tick)
      },
      stop() {
        if (get().phase !== 'running') return
        clear()
        const { shown } = get()
        set({ phase: 'done', stopped: true })
        log('Stopped cleanup-tool.sh in Safe Space', `Stopped after ${shown} of ${LINES} lines`)
      },
      keep() {
        if (get().phase === 'done') set({ kept: true })
      },
      askDiscard() {
        if (get().phase === 'done') set({ confirm: true })
      },
      cancelDiscard() {
        set({ confirm: false })
      },
      discard() {
        const { phase, confirm } = get()
        if (phase !== 'done' || !confirm) return
        set({ phase: 'gone', confirm: false, shown: 0, lines: [], kept: false })
        log('Discarded Safe Space', 'Temporary files deleted', 'A discarded environment is permanently removed.')
      },
      reset() {
        if (get().phase === 'gone') set(fresh())
      },
    }
  })
}

export const useSafe = createSafeStore(appScheduler)
