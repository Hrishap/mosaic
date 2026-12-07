import { appScheduler, useShell } from '../../store/shell'
import type { Spec } from './store'
import { useNotify } from './store'

const KINDS: Record<string, Spec> = {
  info: { app: 'calendar', type: 'info', title: 'Design sync moved to 16:30', body: 'Sample calendar change.', action: 'Open notes', dest: { app: 'notes' } },
  success: { app: 'downloads', type: 'success', title: 'design-export.zip downloaded', body: 'Saved to Downloads.', action: 'Show in Files', dest: { app: 'files' } },
  warning: { app: 'system', type: 'warning', priority: 'important', title: 'Battery at 20 percent', body: 'Sample warning. Power saver is available.', action: 'Power settings', dest: { app: 'settings' } },
  error: { app: 'browser', type: 'error', title: 'Page failed to load', body: 'localhost:5173 refused the connection (sample).', action: 'Open browser', dest: { app: 'web' } },
  approval: { app: 'agent', type: 'approval', priority: 'important', title: 'Claude Code requires permission to access a folder', body: '~/Projects/devpulse. Nothing is read until you answer.', action: 'Review request', dest: { app: 'hub', sheet: 'grant' } },
  system: { app: 'system', type: 'system', title: 'A restart will finish a system change', body: 'Sample system message.', action: 'System settings', dest: { app: 'settings' } },
  task: { app: 'terminal', type: 'task', title: 'Build finished', body: 'npm run build completed (sample).', action: 'Open terminal', dest: { app: 'term' } },
}
export const SAMPLE_KINDS = [['info', 'Information'], ['success', 'Success'], ['warning', 'Warning'], ['error', 'Error'], ['approval', 'Approval'], ['system', 'System'], ['task', 'Background task'], ['later', 'Approval in 6 s'], ['device', 'Device disconnected'], ['burst', '12 at once']] as const

/** The "Try it" buttons. Every sample goes through deliver, so it follows the person's rules and Focus. */
export function sendSample(kind: string, device?: () => void) {
  const n = useNotify.getState()
  if (kind === 'device') return device?.()
  if (kind === 'later') {
    useShell.getState().say('Approval arrives in 6 seconds', 'Lock now to see how it waits for you.', 'amb')
    appScheduler.after(6000, () => useNotify.getState().deliver({ ...KINDS.approval, body: '~/Notes. Nothing is read until you answer.' }))
    return
  }
  if (kind === 'burst') {
    for (let i = 0; i < 12; i++) {
      const dl = i % 2 === 0
      appScheduler.after(50 + i * 90, () => useNotify.getState().deliver(dl
        ? { app: 'downloads', type: 'success', title: `dataset-part-${i / 2 + 1}.csv downloaded`, body: 'Sample item for the busy state.', action: 'Show in Files', dest: { app: 'files' } }
        : { app: 'terminal', type: 'task', title: `Script ${(i + 1) / 2} of 6 finished`, body: 'Sample item for the busy state.', action: 'Open terminal', dest: { app: 'term' } }))
    }
    return
  }
  if (KINDS[kind]) n.deliver(KINDS[kind])
}
